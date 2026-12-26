import { Hono, type Context } from 'hono';
import { getSessionUser } from '../auth';
import { declineSubmitter } from '../decline';
import { clientMeta, waitUntilOf, type AppBindings } from '../http';
import { countCompleted, loadPacket, loadPacketByToken, syncPacket, type Packet, type PacketSigner, type PacketSignerItem } from '../packets';
import { isSubmitterAllowedToSign } from '../signing';
import { packetSigningUrl } from '../urls';
import { formPage, notFoundPage, standardPage } from '../views/layout';
import { awaitingCard, completedCard, declinedCard } from '../views/pages';
import {
  PACKET_BAR_OFFSET,
  PACKET_HEAD,
  packetDetailBody,
  packetHeader,
  packetMessagePage,
  packetStepActions,
  packetSummaryBody,
} from '../views/packets';
import { loadSignerByToken, markSignerOpened, signerFormBody } from './pages';

export const packetRoutes = new Hono<AppBindings>();

function finalPdfPath(item: PacketSignerItem): string | null {
  return item.hasSignedPdf ? `/api/sign/${item.submitterToken}/document/final` : null;
}

function stepPath(signer: PacketSigner, item: PacketSignerItem): string {
  return `/packet/${signer.token}?document=${item.position}`;
}

/** Where the signer goes after a document they cannot sign now: another open one, or the summary. */
function nextStep(signer: PacketSigner, current: PacketSignerItem): { href: string; label: string } | null {
  const open = signer.items.filter((item) => item.state === 'pending' && item !== current);
  const next = open.find((item) => item.position > current.position) ?? open[0];
  if (next) return { href: stepPath(signer, next), label: 'Continue to next document' };
  return current.state === 'pending' ? null : { href: `/packet/${signer.token}`, label: 'View all documents' };
}

packetRoutes.get('/packet/:token', async (c) => {
  // Going back must show current progress, not a cached form that was already submitted.
  c.header('Cache-Control', 'private, no-store');
  const loaded = await loadPacketByToken(c.env, c.req.param('token'));
  if (!loaded) return c.html(notFoundPage(), 404);
  const { packet, signer } = loaded;
  // Repairs packet status if the update after the last signature did not go through.
  await syncPacket(c.env, packet, { origin: new URL(c.req.url).origin, waitUntil: waitUntilOf(c) });

  // Without ?document, the first unfinished document opens, so a reload always resumes.
  const requested = Number(c.req.query('document'));
  const current =
    signer.items.find((item) => item.position === requested) ?? signer.items.find((item) => item.state === 'pending');
  const header = packetHeader({
    packetName: packet.name,
    steps: signer.items.map((item) => ({
      href: stepPath(signer, item),
      title: item.title,
      state: item.state,
      current: item === current,
    })),
  });
  if (!current) {
    const body = packetSummaryBody({
      documents: signer.items.map((item) => ({ title: item.title, state: item.state, downloadUrl: finalPdfPath(item) })),
    });
    return c.html(formPage({ title: packet.name, body: packetMessagePage({ header, body }), extraHead: PACKET_HEAD }));
  }
  return packetDocumentPage(c, packet, signer, current, header);
});

async function packetDocumentPage(
  c: Context<AppBindings>,
  packet: Packet,
  signer: PacketSigner,
  item: PacketSignerItem,
  header: string,
): Promise<Response> {
  const loaded = await loadSignerByToken(c.env, item.submitterToken);
  if (!loaded) return c.html(notFoundPage(), 404);
  const { submission } = loaded;
  const title = `${item.title} - ${packet.name}`;
  const message = (body: string) => c.html(formPage({ title, body: packetMessagePage({ header, body }), extraHead: PACKET_HEAD }));
  const next = nextStep(signer, item);

  if (item.state === 'declined') {
    const card = declinedCard({ submissionName: item.title, declinedAt: submission.declined_at ?? null });
    return message(card + packetStepActions({ title: item.title, downloadUrl: null, next }));
  }
  if (item.state === 'completed') {
    const card = completedCard({ submissionName: item.title, completedAt: loaded.submitter.completed_at });
    const downloadUrl = finalPdfPath(item);
    const note = downloadUrl ? undefined : 'Other signers still need to sign this document.';
    return message(card + packetStepActions({ title: item.title, downloadUrl, note, next }));
  }

  const submitter = await markSignerOpened(c, submission, loaded.submitter);
  if (!(await isSubmitterAllowedToSign(c.env, submission, submitter))) {
    const actions = packetStepActions({ title: item.title, downloadUrl: null, refreshHref: stepPath(signer, item), next });
    return message(awaitingCard({ submissionName: item.title }) + actions);
  }
  const body = await signerFormBody(c.env, submission, submitter, {
    header,
    stickyOffsetClass: PACKET_BAR_OFFSET,
    completedRedirectUrl: `/packet/${signer.token}`,
    declineAction: `/packet/${signer.token}/documents/${item.position}/decline`,
  });
  return c.html(formPage({ title, body, extraHead: PACKET_HEAD }));
}

packetRoutes.post('/packet/:token/documents/:position/decline', async (c) => {
  const loaded = await loadPacketByToken(c.env, c.req.param('token'));
  const item = loaded?.signer.items.find((candidate) => String(candidate.position) === c.req.param('position'));
  const target = item && (await loadSignerByToken(c.env, item.submitterToken));
  if (!target) return c.html(notFoundPage(), 404);
  const reason = (await c.req.parseBody()).reason;
  // A document that was finished in the meantime is refused here and shown as such by the packet page.
  await declineSubmitter(c.env, {
    ...target,
    reason: typeof reason === 'string' ? reason : '',
    ...clientMeta(c),
    origin: new URL(c.req.url).origin,
    waitUntil: waitUntilOf(c),
  });
  return c.redirect(`/packet/${c.req.param('token')}`, 303);
});

packetRoutes.get('/packets/:id', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const packet = await loadPacket(c.env, c.req.param('id'));
  if (!packet) return c.html(notFoundPage(), 404);
  const { origin } = new URL(c.req.url);
  return c.html(
    standardPage({
      title: `${packet.name} - DocuFlare`,
      user,
      path: '/submissions',
      body: packetDetailBody({
        name: packet.name,
        status: packet.status,
        createdAt: packet.createdAt,
        completedDocuments: countCompleted(packet.documents),
        documents: packet.documents,
        signers: packet.signers.map((signer) => ({
          name: signer.name,
          email: signer.email,
          role: signer.role,
          status: signer.status,
          url: packetSigningUrl(origin, signer.token),
          completed: signer.items.filter((item) => item.state === 'completed').length,
          total: signer.items.length,
        })),
      }),
    }),
  );
});

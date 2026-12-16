import type { ReactNode } from 'react';

type Tone = 'success' | 'warning' | 'neutral' | 'info';

export function StatusBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function submissionStatusTone(status: 'pending' | 'completed'): Tone {
  return status === 'completed' ? 'success' : 'warning';
}

export function submissionStatusLabel(status: 'pending' | 'completed'): string {
  return status === 'completed' ? 'Completed' : 'Pending';
}

export function submitterStatusLabel(status: 'pending' | 'opened' | 'completed'): string {
  if (status === 'completed') return 'Signed';
  if (status === 'opened') return 'Opened';
  return 'Awaiting';
}

export function submitterStatusTone(status: 'pending' | 'opened' | 'completed'): Tone {
  if (status === 'completed') return 'success';
  if (status === 'opened') return 'info';
  return 'neutral';
}

import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth';
import { AppLayout } from './components/AppLayout';
import { AuthPage } from './pages/AuthPage';
import { TemplateBuilderPage } from './pages/TemplateBuilderPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { SubmissionsPage } from './pages/SubmissionsPage';
import { NewSubmissionPage } from './pages/NewSubmissionPage';
import { SubmissionDetailPage } from './pages/SubmissionDetailPage';
import { SignPage } from './pages/SignPage';
import { Link } from 'react-router-dom';

function NotFoundPage() {
  return (
    <div className="card empty-state">
      <h1>Page not found</h1>
      <p className="muted">That page doesn&apos;t exist.</p>
      <Link to="/templates" className="btn btn-primary">
        Go to templates
      </Link>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<AuthPage />} />
          <Route path="/sign/:token" element={<SignPage />} />
          <Route element={<AppLayout />}>
            <Route path="/" element={<Navigate to="/templates" replace />} />
            <Route path="/templates" element={<TemplatesPage />} />
            <Route path="/templates/new" element={<TemplateBuilderPage />} />
            <Route path="/templates/:id/edit" element={<TemplateBuilderPage />} />
            <Route path="/submissions" element={<SubmissionsPage />} />
            <Route path="/submissions/new" element={<NewSubmissionPage />} />
            <Route path="/submissions/:id" element={<SubmissionDetailPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

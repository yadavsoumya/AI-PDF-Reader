import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

interface ProtectedRouteProps {
  children?: ReactNode;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center px-gutter-md">
        <div
          role="status"
          className="inline-flex items-center gap-3 px-5 py-3 rounded-full border border-border-subtle bg-surface-secondary"
        >
          <span className="w-2 h-2 rounded-full bg-scanner-laser animate-pulse" />
          <span className="font-mono text-mono-sm text-foreground-muted">
            VERIFYING SESSION...
          </span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return children ? <>{children}</> : <Outlet />;
}

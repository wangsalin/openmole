import { useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { AdminShell } from './layout/AdminShell';
import { ForgotPasswordPage } from './modules/auth/ForgotPasswordPage';
import { OAuthCallbackPage } from './modules/auth/OAuthCallbackPage';
import { RegisterPage } from './modules/auth/RegisterPage';
import { LoginView } from './modules/auth/LoginView';
import { ResetPasswordPage } from './modules/auth/ResetPasswordPage';
import { VerifyEmailPage } from './modules/auth/VerifyEmailPage';

export function App() {
  const auth = useAuth();
  const location = useLocation();
  if (location.pathname === '/auth/oauth/callback') {
    return <OAuthCallbackPage />;
  }
  if (location.pathname === '/auth/forgot-password') {
    return <ForgotPasswordPage />;
  }
  if (location.pathname === '/auth/register') {
    return <RegisterPage />;
  }
  if (location.pathname === '/auth/reset-password') {
    return <ResetPasswordPage />;
  }
  if (location.pathname === '/auth/verify-email') {
    return <VerifyEmailPage />;
  }
  if (!auth.token) return <LoginView />;
  return <AdminShell />;
}

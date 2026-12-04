import { AlertTriangle } from 'lucide-react';
import { LinkButton } from '@/components/ui/Button';
import { GlassPublicFrame } from '@/components/glass/GlassPublicFrame';

interface Props {
  message: string;
  loginLink?: boolean;
}

export function ClaimError({ message, loginLink = false }: Props) {
  return (
    <GlassPublicFrame>
      <div className="gx-panel gx-auth">
        <div className="gx-auth-center">
          <span className="gx-auth-icon gx-auth-icon--danger" aria-hidden="true">
            <AlertTriangle size={24} />
          </span>
          <div>
            <h2 className="gx-auth-title">Invitation Invalid</h2>
            <p className="gx-auth-text" style={{ marginTop: 10 }}>{message}</p>
          </div>
          {loginLink && (
            <LinkButton href="/login" size="lg">
              Go to Login
            </LinkButton>
          )}
        </div>
      </div>
    </GlassPublicFrame>
  );
}

import {
  confirmSchema,
  loginSchema,
  registerSchema,
  resetConfirmSchema,
  resetRequestSchema,
  sessionSchema,
} from '@messenger/shared/schemas/api/auth';
import { useEffect, useRef, useState } from 'react';
import { AuthForm } from '../../features/auth';
import {
  authConfirm,
  authConfirmReset,
  authLogin,
  authRegister,
  authRequestReset,
} from '../../shared/api/generated/auth/auth';
import { signedIn } from '../../shared/auth/session';
import { errorText } from '../../shared/lib/form-errors';
import { navigate, useLocation } from '../../shared/lib/location';
import { returnPath } from '../../shared/lib/routes';
import { FormError } from '../../shared/ui/controls';
import { Link } from '../../shared/ui/Link';

const Notice = ({ title, children }: { readonly title: string; readonly children: string }) => (
  <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 p-4">
    <h1 className="text-2xl font-bold">{title}</h1>
    <p>{children}</p>
    <Link href="/login" className="underline">
      Go to sign in
    </Link>
  </main>
);

const email = { name: 'email', label: 'Email', type: 'email', autoComplete: 'email' } as const;
const password = (autoComplete: string) =>
  ({ name: 'password', label: 'Password', type: 'password', autoComplete }) as const;

export const LoginPage = () => {
  const { query } = useLocation();
  return (
    <AuthForm
      title="Sign in"
      schema={loginSchema}
      inputs={[email, password('current-password')]}
      submitLabel="Sign in"
      onSubmit={async (values) => {
        signedIn(sessionSchema.parse(await authLogin(values)));
        navigate(returnPath(query), { replace: true });
      }}
      footer={
        <p className="flex justify-between text-sm">
          <Link href="/register" className="underline">
            Create an account
          </Link>
          <Link href="/reset-password" className="underline">
            Forgot password?
          </Link>
        </p>
      }
    />
  );
};

export const RegisterPage = () => {
  const [sent, setSent] = useState(false);
  if (sent)
    return (
      <Notice title="Check your email">
        Open the link we sent to finish creating your account.
      </Notice>
    );
  return (
    <AuthForm
      title="Create an account"
      schema={registerSchema}
      inputs={[
        email,
        { name: 'username', label: 'Username', type: 'text', autoComplete: 'username' },
        password('new-password'),
      ]}
      submitLabel="Register"
      onSubmit={async (values) => {
        await authRegister(values);
        setSent(true);
      }}
      footer={
        <Link href="/login" className="text-sm underline">
          I already have an account
        </Link>
      }
    />
  );
};

export const ConfirmPage = () => {
  const { query } = useLocation();
  const token = query.get('token') ?? '';
  const [result, setResult] = useState<{ done: boolean; problem: string | null }>({
    done: false,
    problem: null,
  });
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const valid = confirmSchema.safeParse({ token });
    if (!valid.success) {
      setResult({ done: false, problem: 'This link is not valid.' });
      return;
    }
    authConfirm(valid.data).then(
      () => setResult({ done: true, problem: null }),
      (error: unknown) => setResult({ done: false, problem: errorText(error) }),
    );
  }, [token]);
  if (result.done)
    return <Notice title="Account ready">Your account was created. You can sign in now.</Notice>;
  return (
    <main className="mx-auto max-w-sm p-4">
      {result.problem === null ? (
        <p>Confirming…</p>
      ) : (
        <>
          <FormError message={result.problem} />
          <Link href="/register" className="underline">
            Register again
          </Link>
        </>
      )}
    </main>
  );
};

export const ResetPage = () => {
  const { query } = useLocation();
  const token = query.get('token');
  const [done, setDone] = useState<'sent' | 'changed' | null>(null);
  if (done === 'sent')
    return (
      <Notice title="Check your email">
        If the address has an account, a reset link is on its way.
      </Notice>
    );
  if (done === 'changed')
    return (
      <Notice title="Password changed">
        All devices were signed out. Sign in with the new password.
      </Notice>
    );
  return token ? (
    <AuthForm
      key="change"
      title="Choose a new password"
      schema={resetConfirmSchema.pick({ password: true })}
      inputs={[password('new-password')]}
      submitLabel="Change password"
      onSubmit={async (values) => {
        await authConfirmReset({ token, ...values });
        setDone('changed');
      }}
    />
  ) : (
    <AuthForm
      key="request"
      title="Reset your password"
      schema={resetRequestSchema}
      inputs={[email]}
      submitLabel="Send reset link"
      onSubmit={async (values) => {
        await authRequestReset(values);
        setDone('sent');
      }}
      footer={
        <Link href="/login" className="text-sm underline">
          Back to sign in
        </Link>
      }
    />
  );
};

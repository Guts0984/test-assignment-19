import type { JobPayload } from '@messenger/shared/jobs/registry';

export const renderEmail = (mail: JobPayload<'email'>): { subject: string; text: string } => {
  switch (mail.template) {
    case 'confirm':
      return {
        subject: 'Confirm your account',
        text: `Open this link to finish creating your account:\n${mail.url}\n\nIf you did not register, ignore this message.`,
      };
    case 'alreadyRegistered':
      return {
        subject: 'You already have an account',
        text: `Someone tried to register with this address. Sign in here:\n${mail.url}`,
      };
    case 'passwordReset':
      return {
        subject: 'Reset your password',
        text: `Open this link to choose a new password:\n${mail.url}\n\nIf you did not ask for it, ignore this message.`,
      };
    case 'newSignIn':
      return {
        subject: 'New sign-in to your account',
        text: `A new device signed in.\nBrowser: ${mail.userAgent}\nAddress: ${mail.ip}\n\nIf it was not you, end that device and change your password.`,
      };
  }
};

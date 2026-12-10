type GymEmail = {to: string; subject: string; text: string; html?: string};

export function configuredGymEmail(environment: object) {
  const sender = Reflect.get(environment, 'INVITE_EMAIL_FROM');
  const binding = Reflect.get(environment, 'EMAIL') as SendEmail | undefined;
  if (typeof sender !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sender) ||
      typeof binding?.send !== 'function') return null;
  return {
    send(message: GymEmail) {
      return binding.send({
        from: {email: sender, name: 'Iron House Gym Osimo'}, to: message.to,
        subject: message.subject, text: message.text, html: message.html,
      });
    },
  };
}

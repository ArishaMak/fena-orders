export interface SendEmailInput {
  dedupeKey: string;
  orderId: string;
  to: string;
  subject: string;
  body: string;
}

export interface SendEmailResult {
  messageId: string;
  delivered: boolean;
}

export interface EmailPort {
  send(input: SendEmailInput): Promise<SendEmailResult>;
}

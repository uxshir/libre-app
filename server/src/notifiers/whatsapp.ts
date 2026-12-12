/**
 * WhatsApp through Meta's WhatsApp Cloud API.
 *
 * WhatsApp only lets a business number start a conversation with an approved
 * message template. Create a template (category Utility) whose body has one
 * variable, e.g. "Glucose alert: {{1}}", and set WHATSAPP_TEMPLATE to its name.
 * Without a template, plain text only arrives within 24 hours of your last
 * message to the business number.
 */
export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  /** Your own number in international format without +, e.g. 9725XXXXXXXX. */
  to: string;
  template?: string;
  templateLanguage?: string;
  apiVersion?: string;
}

export async function sendWhatsApp(cfg: WhatsAppConfig, text: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const url = `https://graph.facebook.com/${cfg.apiVersion ?? 'v21.0'}/${cfg.phoneNumberId}/messages`;
  const body = cfg.template
    ? {
        messaging_product: 'whatsapp',
        to: cfg.to,
        type: 'template',
        template: {
          name: cfg.template,
          language: { code: cfg.templateLanguage ?? 'en' },
          components: [{ type: 'body', parameters: [{ type: 'text', text }] }],
        },
      }
    : { messaging_product: 'whatsapp', to: cfg.to, type: 'text', text: { body: text } };
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const json: any = await res.json().catch(() => ({}));
    throw new Error(`WhatsApp: ${json?.error?.message ?? res.status}`);
  }
}

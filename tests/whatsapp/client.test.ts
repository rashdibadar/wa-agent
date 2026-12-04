import { describe, it, expect, vi } from 'vitest';
import { MetaWhatsAppClient } from '../../src/whatsapp/client.js';

describe('MetaWhatsAppClient', () => {
  const phoneNumberId = '123456789012345';
  const accessToken = 'meta-access-token';

  it('sends a text message to Graph API v21.0 messages endpoint', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ messages: [{ id: 'wamid.out.1' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new MetaWhatsAppClient({
      phoneNumberId,
      accessToken,
      fetchFn: fetchMock,
    });

    await client.sendText('447700900123', 'Hello from Crowd!');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    });

    const parsedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(parsedBody).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '447700900123',
      type: 'text',
      text: {
        preview_url: false,
        body: 'Hello from Crowd!',
      },
    });
  });

  it('sends interactive reply buttons to Graph API v21.0 messages endpoint', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ messages: [{ id: 'wamid.out.2' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new MetaWhatsAppClient({
      phoneNumberId,
      accessToken,
      fetchFn: fetchMock,
    });

    await client.sendInteractiveButtons('447700900123', 'How can Crowd help today?', [
      { id: 'services', title: 'Services' },
      { id: 'offices', title: 'Global Offices' },
      { id: 'start_project', title: 'Start a Project' },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`);
    expect(init?.method).toBe('POST');

    const parsedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(parsedBody).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '447700900123',
      type: 'interactive',
      interactive: {
        type: 'button',
        body: {
          text: 'How can Crowd help today?',
        },
        action: {
          buttons: [
            { type: 'reply', reply: { id: 'services', title: 'Services' } },
            { type: 'reply', reply: { id: 'offices', title: 'Global Offices' } },
            { type: 'reply', reply: { id: 'start_project', title: 'Start a Project' } },
          ],
        },
      },
    });
  });

  it('throws a descriptive error when the Meta API responds with a non-2xx status', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Invalid OAuth access token' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new MetaWhatsAppClient({
      phoneNumberId,
      accessToken,
      fetchFn: fetchMock,
    });

    await expect(client.sendText('447700900123', 'Hi')).rejects.toThrow(/401/);
  });

  it('validates interactive button count is between 1 and 3', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = new MetaWhatsAppClient({
      phoneNumberId,
      accessToken,
      fetchFn: fetchMock,
    });

    await expect(client.sendInteractiveButtons('447700900123', 'Pick one', [])).rejects.toThrow();
    await expect(
      client.sendInteractiveButtons('447700900123', 'Pick one', [
        { id: '1', title: 'One' },
        { id: '2', title: 'Two' },
        { id: '3', title: 'Three' },
        { id: '4', title: 'Four' },
      ]),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

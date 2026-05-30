export type SlackFileDownload = Readonly<{
  data: string;
  mimeType: string;
  bytes: number;
}>;

export type SlackFiles = Readonly<{
  download: (urlPrivate: string) => Promise<SlackFileDownload>;
}>;

export const buildSlackFiles = (
  botToken: string,
  fetchFn: typeof fetch = fetch,
): SlackFiles => ({
  download: async (urlPrivate: string): Promise<SlackFileDownload> => {
    const res = await fetchFn(urlPrivate, {
      headers: { Authorization: `Bearer ${botToken}` },
    });
    if (!res.ok) {
      throw new Error(`slack file download failed: ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      data: buf.toString('base64'),
      mimeType: res.headers.get('content-type') ?? 'application/octet-stream',
      bytes: buf.byteLength,
    };
  },
});

export function postForm(path: string, fields: Record<string, string>): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fields),
  });
}

export async function readFormError(
  response: Response,
): Promise<{ code: string; message: string }> {
  const body = (await response.json().catch(() => null)) as {
    error?: { code?: unknown; message?: unknown };
  } | null;
  const { code, message } = body?.error ?? {};
  return {
    code: typeof code === 'string' ? code : 'error',
    message: typeof message === 'string' ? message : 'Something went wrong. Please try again.',
  };
}

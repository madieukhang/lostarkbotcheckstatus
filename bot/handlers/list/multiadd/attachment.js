import { t } from '../../../services/i18n/index.js';
import { readBodyWithin } from '../../../utils/responseBody.js';

// The same 1 MB the attachment check allows; the download gets 15 s (chosen).
const MULTIADD_FILE_MAX_BYTES = 1024 * 1024;
const MULTIADD_DOWNLOAD_TIMEOUT_MS = 15_000;

export function validateMultiaddAttachment(file, lang = 'en') {
  const rules = [
    {
      invalid: () => !file,
      message: () => t('dialogue.multiadd.attachment.required', lang),
    },
    {
      invalid: () => !file?.name?.toLowerCase().endsWith('.xlsx'),
      message: () => t('dialogue.multiadd.attachment.wrongType', lang, { name: file?.name }),
    },
    {
      invalid: () => file.size > MULTIADD_FILE_MAX_BYTES,
      message: () => t('dialogue.multiadd.attachment.tooLarge', lang, {
        size: (file.size / 1024).toFixed(1),
      }),
    },
  ];
  const violation = rules.find(({ invalid }) => invalid());
  return violation?.message() || null;
}

export async function downloadMultiaddAttachment(file, lang = 'en') {
  try {
    const response = await fetch(file.url, { signal: AbortSignal.timeout(MULTIADD_DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, content: t('dialogue.multiadd.attachment.httpFailed', lang, { status: response.status }) };
    }
    return { ok: true, buffer: await readBodyWithin(response, MULTIADD_FILE_MAX_BYTES) };
  } catch (err) {
    console.error('[multiadd] Download failed:', err);
    return { ok: false, content: t('dialogue.multiadd.attachment.networkFailed', lang, { error: err.message }) };
  }
}

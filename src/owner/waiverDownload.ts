import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { portalBaseUrl } from './moneyLive';
import { supabase } from '@/lib/supabase';

/** The web "Download PDF" button: the signed membership agreement for one family. */
export async function downloadWaiverPdf(familyId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const base = portalBaseUrl();
  if (!base) return { ok: false, error: 'The front desk portal link is not set on this phone.' };
  const { data: { session } } = await supabase.auth.getSession();
  const url = `${base}/api/admin/waivers/${encodeURIComponent(familyId)}/pdf`;
  const headers = { Authorization: `Bearer ${session?.access_token ?? ''}` };
  try {
    if (Platform.OS === 'web') {
      const response = await fetch(url, { headers });
      if (!response.ok) return { ok: false, error: 'The agreement could not be downloaded.' };
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = 'membership-agreement.pdf';
      link.click();
      return { ok: true };
    }
    const file = await File.downloadFileAsync(url, new File(Paths.cache, `agreement-${familyId}.pdf`), { headers, idempotent: true });
    await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf' });
    return { ok: true };
  } catch {
    return { ok: false, error: 'The agreement could not be downloaded.' };
  }
}

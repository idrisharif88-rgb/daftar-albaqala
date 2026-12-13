import { useCallback } from 'react';
import { useIonActionSheet, useIonToast } from '@ionic/react';
import { openSms, openWhatsApp } from '../../lib/notify';
import type { Messages } from './messages';

/**
 * A notice AFTER the entry is already recorded — the sender told of a payout
 * once the receiver's proof went out, or a tenant's receipt. Unlike
 * useContactNotifier nothing hangs on it, so «تخطٍّ» just closes.
 *
 * Its own action-sheet hook: one Ionic overlay per hook instance (CLAUDE.md),
 * and this sheet opens right after the notifier's own sheet.
 */
export function useSecondNotice(): (phone: string, header: string, texts: Messages) => Promise<void> {
  const [presentSheet] = useIonActionSheet();
  const [presentToast] = useIonToast();
  return useCallback((phone, header, texts) => new Promise<void>((resolve) => {
    if (!phone.trim()) { resolve(); return; }
    let choice: 'whatsapp' | 'sms' | null = null;
    // Deferred: the previous sheet / the app switch must finish first.
    setTimeout(() => {
      void presentSheet({
        header,
        buttons: [
          { text: 'إرسال عبر واتساب', cssClass: 'as-olive', handler: () => { choice = 'whatsapp'; } },
          { text: 'إرسال برسالة نصية', cssClass: 'as-olive', handler: () => { choice = 'sms'; } },
          { text: 'تخطٍّ', role: 'cancel', cssClass: 'as-olive' },
        ],
        onDidDismiss: () => {
          void (async () => {
            if (choice) {
              const ok = choice === 'whatsapp'
                ? await openWhatsApp(phone, texts.whatsapp)
                : await openSms(phone, texts.sms);
              if (!ok) void presentToast({ message: 'تعذّر فتح التطبيق لإرسال الإشعار', duration: 2500, color: 'warning' });
            }
            resolve();
          })();
        },
      });
    }, 450);
  }), [presentSheet, presentToast]);
}

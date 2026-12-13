import { Capacitor, registerPlugin } from '@capacitor/core';
import { expectReturn } from './biometric';

// Pick a customer's name + number from the phone's saved contacts.
//
// NO CONTACTS PERMISSION IS INVOLVED, deliberately. The app used to hold
// READ_CONTACTS — plus WRITE_CONTACTS, which it never used and only declared
// because @capacitor-community/contacts bundles both under one permission alias
// and refuses to open unless both are present. READ_CONTACTS means "let me read
// the entire address book at will", and Google Play prices it accordingly: a
// prominent in-app disclosure, a privacy-policy section and a Data Safety
// declaration, all to fill in two fields on a form.
//
// So the plugin is gone and Android's own picker is used instead
// (`ContactPickerPlugin.java`): the user chooses one contact, Android hands back
// that one row, and the address book is never exposed. No dialog is ever shown.
//
// On the web the browser's own Contact Picker API is used where it exists
// (Chrome on Android): the same one-row choice, no address-book access.
// iPhone Safari and desktop browsers have none — the button is hidden there.

export interface PickedContact {
  name: string;
  phone: string;
}

interface ContactPickerPlugin {
  pick(): Promise<{ name?: string; phone?: string; cancelled?: boolean }>;
}

const ContactPicker = registerPlugin<ContactPickerPlugin>('ContactPicker');

/** The phone's own contacts picker exists only in the Android app — a browser
 *  (the iPhone web version) has none, so the button is not shown there. */
export function contactPickerAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' || webPicker() !== null;
}

interface WebContacts { select(props: string[], opts: { multiple: boolean }): Promise<Array<{ name?: string[]; tel?: string[] }>> }
/** The browser's Contact Picker, or null when this browser has none. */
function webPicker(): WebContacts | null {
  if (Capacitor.getPlatform() !== 'web' || typeof navigator === 'undefined') return null;
  const c = (navigator as Navigator & { contacts?: WebContacts }).contacts;
  return c && typeof c.select === 'function' ? c : null;
}

export async function pickContact(): Promise<PickedContact | null> {
  expectReturn(); // the lock must not greet the owner on the way back
  const web = webPicker();
  if (web) {
    try {
      const [row] = await web.select(['name', 'tel'], { multiple: false });
      if (!row) return null;
      return { name: (row.name?.[0] ?? '').trim(), phone: (row.tel?.[0] ?? '').replace(/[\s-]+/g, '') };
    } catch {
      return null; // cancelled, or the browser refused
    }
  }
  if (Capacitor.getPlatform() !== 'android') return null;
  try {
    const result = await ContactPicker.pick();
    if (result.cancelled) return null;
    return {
      name: (result.name ?? '').trim(),
      // Strip spaces and dashes so it matches the format the app stores and
      // checks for uniqueness against.
      phone: (result.phone ?? '').replace(/[\s-]+/g, ''),
    };
  } catch (err) {
    // No contacts app, or the row could not be read. The manual fields still
    // work, so this must not become an error the owner has to dismiss.
    console.warn('contact picker unavailable', err);
    return null;
  }
}

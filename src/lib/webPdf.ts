// Handing a ready-made PDF over in the WEB version.
//
// The iPhone home-screen app has no print dialog and no download folder, but
// its share sheet takes a file and offers both «طباعة» and WhatsApp. Browsers
// open that sheet only straight from a tap, so build the PDF BEFORE the tap
// and call these with no await in front.

function toFile(base64: string, filename: string): File {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new File([bytes], filename, { type: 'application/pdf' });
}

async function shareSheet(file: File): Promise<void> {
  try {
    await navigator.share({ files: [file] });
  } catch (err) {
    // Closing the sheet is a choice, not a failure.
    if (!(err instanceof DOMException && err.name === 'AbortError')) throw err;
  }
}

const touchDevice = () => navigator.maxTouchPoints > 1;
const canShare = (file: File) => typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

/** A link click: unlike window.open it is not taken for a pop-up. */
function follow(file: File, download: boolean): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  if (download) a.download = file.name;
  else a.target = '_blank';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Phone → the share sheet («طباعة» is in it); computer → the PDF opens in a tab. */
export async function webPrintPdf(base64: string, filename: string): Promise<void> {
  const file = toFile(base64, filename);
  if (touchDevice() && canShare(file)) return shareSheet(file);
  follow(file, false);
}

/** Phone → the share sheet; computer → a download. */
export async function webSharePdf(base64: string, filename: string): Promise<void> {
  const file = toFile(base64, filename);
  if (touchDevice() && canShare(file)) return shareSheet(file);
  follow(file, true);
}

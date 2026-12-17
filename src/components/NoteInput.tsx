import { IonItem, IonTextarea } from '@ionic/react';

// A note field that grows with what is written. In a one-line field the iPhone
// hides the start of a long note and gives no way to slide back to it.

interface Props {
  value: string;
  onChange: (value: string) => void;
  maxlength?: number;
}

const NoteInput: React.FC<Props> = ({ value, onChange, maxlength }) => (
  <IonItem>
    <IonTextarea label="ملاحظة (اختياري)" labelPlacement="stacked" autoGrow rows={1} maxlength={maxlength} value={value}
      // A note is one line in messages, reports and receipts: Enter is a space.
      onIonInput={(e) => onChange((e.detail.value ?? '').replace(/\s*\n\s*/g, ' '))} />
  </IonItem>
);

export default NoteInput;

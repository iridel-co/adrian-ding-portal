import { GroupRegistrationAcknowledgmentEmail } from "../src/features/crm/registration-template";
import { groupPreview } from "./_data";
export default function Preview() {
  return <GroupRegistrationAcknowledgmentEmail {...groupPreview(6, "early_bird")} />;
}

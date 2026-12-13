import { GroupRegistrationPaymentEmail } from "../src/features/crm/registration-template";
import { groupPreview, previewDestinations } from "./_data";
export default function Preview() {
  return <GroupRegistrationPaymentEmail {...groupPreview(6, "early_bird")} destinations={previewDestinations} />;
}

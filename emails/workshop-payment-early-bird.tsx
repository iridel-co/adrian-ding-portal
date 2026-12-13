import { RegistrationPaymentEmail } from "../src/features/crm/registration-template";
import { registrant, course, session, previewDestinations } from "./_data";
export default function Preview() {
  return <RegistrationPaymentEmail registrant={{ ...registrant, occupation: null, priceRate: "early_bird", priceCentavos: 550000 }} course={course} session={session} destinations={previewDestinations} />;
}

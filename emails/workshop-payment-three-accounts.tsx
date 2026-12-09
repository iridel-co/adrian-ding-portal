import { RegistrationPaymentEmail } from "../src/features/crm/registration-template";
import { registrant, course, session, account } from "./_data";

export default function Preview() {
  return <RegistrationPaymentEmail registrant={registrant} course={course} session={session} destinations={[
    { account, qrUrl: "/static/payment-qr.svg" },
    { account: { providerName: "GCash", accountName: "Maximum Impact Training and Development Services", accountNumber: "09171234567" }, qrUrl: "/static/payment-qr.svg" },
    { account: { providerName: "Maya", accountName: "Maximum Impact Training and Development Services", accountNumber: "09179876543" }, qrUrl: "/static/payment-qr.svg" }
  ]} />;
}

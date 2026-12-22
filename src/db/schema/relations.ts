import { defineRelations } from "drizzle-orm";

import { activityLog } from "./activity-log";
import { account, session, user, verification } from "./auth";
import { corporateInquiry, crmEmailJob, crmSubmissionKey, inquiryContact, registration, registrationBooking, registrationParticipant } from "./crm";
import { crmContactSettings } from "./crm-contact-settings";
import { faq } from "./faq";
import { media } from "./media";
import { siteProfile } from "./profile";
import { paymentAccount } from "./payments";
import { client, inhouseProgram, testimonial, workshopClient } from "./showcase";
import { taxonomyTerm } from "./taxonomy";
import { workshop, workshopSession, workshopTag } from "./workshops";

export const relations = defineRelations(
  {
    user,
    session,
    account,
    verification,
    media,
    taxonomyTerm,
    workshop,
    workshopTag,
    workshopSession,
    inhouseProgram,
    paymentAccount,
    testimonial,
    client,
    workshopClient,
    siteProfile,
    faq,
    activityLog,
    corporateInquiry,
    inquiryContact,
    crmContactSettings,
    crmEmailJob,
    crmSubmissionKey,
    registration,
    registrationBooking,
    registrationParticipant
  },
  (r) => ({
    user: {
      sessions: r.many.session({ from: r.user.id, to: r.session.userId }),
      accounts: r.many.account({ from: r.user.id, to: r.account.userId })
    },
    session: {
      user: r.one.user({ from: r.session.userId, to: r.user.id })
    },
    account: {
      user: r.one.user({ from: r.account.userId, to: r.user.id })
    },
    workshop: {
      heroMedia: r.one.media({ from: r.workshop.heroMediaId, to: r.media.id }),
      tags: r.many.workshopTag({ from: r.workshop.id, to: r.workshopTag.workshopId }),
      sessions: r.many.workshopSession({ from: r.workshop.id, to: r.workshopSession.workshopId }),
      clients: r.many.workshopClient({ from: r.workshop.id, to: r.workshopClient.workshopId })
    },
    workshopClient: {
      workshop: r.one.workshop({ from: r.workshopClient.workshopId, to: r.workshop.id }),
      client: r.one.client({ from: r.workshopClient.clientId, to: r.client.id })
    },
    workshopTag: {
      workshop: r.one.workshop({ from: r.workshopTag.workshopId, to: r.workshop.id }),
      term: r.one.taxonomyTerm({ from: r.workshopTag.termId, to: r.taxonomyTerm.id })
    },
    workshopSession: {
      workshop: r.one.workshop({ from: r.workshopSession.workshopId, to: r.workshop.id }),
      registrations: r.many.registration({ from: r.workshopSession.id, to: r.registration.workshopSessionId }),
      registrationBookings: r.many.registrationBooking({ from: r.workshopSession.id, to: r.registrationBooking.workshopSessionId })
    },
    corporateInquiry: {
      emailJobs: r.many.crmEmailJob({ from: r.corporateInquiry.id, to: r.crmEmailJob.corporateInquiryId })
    },
    crmEmailJob: {
      corporateInquiry: r.one.corporateInquiry({ from: r.crmEmailJob.corporateInquiryId, to: r.corporateInquiry.id }),
      registration: r.one.registration({ from: r.crmEmailJob.registrationId, to: r.registration.id }),
      registrationBooking: r.one.registrationBooking({ from: r.crmEmailJob.registrationBookingId, to: r.registrationBooking.id })
    },
    registration: {
      workshopSession: r.one.workshopSession({ from: r.registration.workshopSessionId, to: r.workshopSession.id }),
      emailJobs: r.many.crmEmailJob({ from: r.registration.id, to: r.crmEmailJob.registrationId }),
      submissionKeys: r.many.crmSubmissionKey({ from: r.registration.id, to: r.crmSubmissionKey.registrationId })
    },
    registrationBooking: {
      workshopSession: r.one.workshopSession({ from: r.registrationBooking.workshopSessionId, to: r.workshopSession.id }),
      participants: r.many.registrationParticipant({ from: r.registrationBooking.id, to: r.registrationParticipant.bookingId }),
      emailJobs: r.many.crmEmailJob({ from: r.registrationBooking.id, to: r.crmEmailJob.registrationBookingId }),
      submissionKeys: r.many.crmSubmissionKey({ from: r.registrationBooking.id, to: r.crmSubmissionKey.registrationBookingId })
    },
    registrationParticipant: {
      booking: r.one.registrationBooking({ from: r.registrationParticipant.bookingId, to: r.registrationBooking.id })
    },
    crmSubmissionKey: {
      registration: r.one.registration({ from: r.crmSubmissionKey.registrationId, to: r.registration.id }),
      corporateInquiry: r.one.corporateInquiry({ from: r.crmSubmissionKey.corporateInquiryId, to: r.corporateInquiry.id }),
      registrationBooking: r.one.registrationBooking({ from: r.crmSubmissionKey.registrationBookingId, to: r.registrationBooking.id })
    },
    inhouseProgram: {
      image: r.one.media({ from: r.inhouseProgram.imageMediaId, to: r.media.id })
    },
    testimonial: {
      photo: r.one.media({ from: r.testimonial.photoMediaId, to: r.media.id }),
      workshop: r.one.workshop({ from: r.testimonial.workshopId, to: r.workshop.id })
    },
    client: {
      logo: r.one.media({ from: r.client.logoMediaId, to: r.media.id }),
      industry: r.one.taxonomyTerm({ from: r.client.industryTermId, to: r.taxonomyTerm.id })
    },
    paymentAccount: {
      qrMedia: r.one.media({ from: r.paymentAccount.qrMediaId, to: r.media.id })
    },
    siteProfile: {
      portrait: r.one.media({ from: r.siteProfile.portraitMediaId, to: r.media.id })
    },
    activityLog: {
      user: r.one.user({ from: r.activityLog.userId, to: r.user.id })
    }
  })
);

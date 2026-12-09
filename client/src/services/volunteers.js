import { api } from "./api";

export const applyToVolunteer = (body) => api.post("/volunteers", body).then((r) => r.data);
export const listVolunteers = (params) => api.get("/volunteers", { params }).then((r) => r.data);
export const updateVolunteer = (id, status) => api.patch(`/volunteers/${id}`, { status }).then((r) => r.data);

export const VOLUNTEER_INTERESTS = [
  "child_education", "winter_clothes", "festival_relief", "disaster_relief", "blood_camps", "patient_support", "awareness",
  "donor_management", "emergency_response", "social_media", "fundraising", "event_management", "tech",
];
export const VOLUNTEER_AVAILABILITY = ["weekdays", "weekends", "evenings", "anytime"];
export const VOLUNTEER_OCCUPATIONS = ["student", "job", "business", "other"];

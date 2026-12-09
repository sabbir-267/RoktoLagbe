import VolunteerApplication from "../models/VolunteerApplication.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { normalizePhone } from "../utils/phone.js";
import { canonicalDistrict } from "../utils/districts.js";
import { sendEmail, clientUrl } from "../services/emailService.js";

// Where applications go: BBF's official address (override with BBF_VOLUNTEER_EMAIL)
const bbfEmail = () => process.env.BBF_VOLUNTEER_EMAIL || "bbfofficial2018@gmail.com";

const INTEREST = {
  child_education: "Education support for poor children", winter_clothes: "Winter clothes drive",
  festival_relief: "Eid & festival food and clothes", disaster_relief: "Disaster relief", patient_support: "Supporting sick patients",
  blood_camps: "Blood donation camps", donor_management: "Finding & managing donors", emergency_response: "Emergency blood response",
  awareness: "Awareness campaigns", social_media: "Social media & design", fundraising: "Fundraising",
  event_management: "Events & logistics", tech: "Tech & the RoktoLagbe app",
};
const AVAIL = { weekdays: "Weekdays", weekends: "Weekends", evenings: "Evenings", anytime: "Any time" };
const OCC = { student: "Student", job: "Job holder", business: "Business", other: "Other" };
const GENDER = { male: "Male", female: "Female", other: "Other" };

const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const rowsOf = (a) => [
  ["Name", a.name],
  ["Phone", a.phone],
  ["Email", a.email],
  ["Gender", GENDER[a.gender]],
  ["Age", a.age],
  ["Blood group", a.bloodGroup],
  ["District", a.district],
  ["Area", a.area],
  ["Occupation", OCC[a.occupation]],
  ["Institution / workplace", a.institution],
  ["Wants to help with", a.interests.map((i) => INTEREST[i]).join(", ")],
  ["Available", AVAIL[a.availability]],
  ["Why they want to volunteer", a.motivation],
  ["Experience", a.experience],
  ["RoktoLagbe account", a.user ? "Yes (logged in)" : "No (guest)"],
  ["Applied", a.createdAt.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" })],
].filter(([, v]) => v !== undefined && v !== null && v !== "");

const emailToBbf = (a) => {
  const rows = rowsOf(a);
  const text = `New volunteer application for Bondhu Britto Foundation (via RoktoLagbe)\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n`;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:620px">
      <h2 style="color:#124b8a;margin:0 0 4px">New volunteer application</h2>
      <p style="color:#555;margin:0 0 16px">Bondhu Britto Foundation, sent from the RoktoLagbe website</p>
      <table style="border-collapse:collapse;width:100%">
        ${rows.map(([k, v]) => `<tr><td style="padding:8px;border:1px solid #e5e7eb;background:#f9fafb;font-weight:bold;width:38%;vertical-align:top">${esc(k)}</td><td style="padding:8px;border:1px solid #e5e7eb;white-space:pre-wrap">${esc(v)}</td></tr>`).join("")}
      </table>
      <p style="color:#888;font-size:12px;margin-top:16px">Reply to the volunteer directly using the phone number or email above.</p>
    </div>`;
  return sendEmail({ to: bbfEmail(), subject: `Volunteer application: ${a.name} (${a.district})`, text, html });
};

const thankApplicant = (a) =>
  a.email
    ? sendEmail({
        to: a.email,
        subject: "Thank you for volunteering with Bondhu Britto Foundation",
        text: `Dear ${a.name},\n\nThank you for offering your time to Bondhu Britto Foundation (BBF). We have received your volunteer application and our team will contact you soon at ${a.phone}.\n\nTogether we keep blood reaching the people who need it.\n\nBondhu Britto Foundation & RoktoLagbe\n${clientUrl()}`,
      })
    : Promise.resolve();

const toDto = (a) => ({
  id: a._id,
  name: a.name, phone: a.phone, email: a.email, gender: a.gender, age: a.age, bloodGroup: a.bloodGroup,
  district: a.district, area: a.area, occupation: a.occupation, institution: a.institution,
  interests: a.interests, availability: a.availability, motivation: a.motivation, experience: a.experience,
  status: a.status, emailedToBbf: a.emailedToBbf, member: Boolean(a.user), createdAt: a.createdAt,
});

// POST /api/volunteers   Guests and members apply to volunteer with BBF
export const applyToVolunteer = asyncHandler(async (req, res) => {
  const b = req.body;
  const district = canonicalDistrict(b.district);
  if (!district) throw new ApiError(400, "Choose your district");
  const app = await VolunteerApplication.create({
    user: req.user?._id,
    name: b.name.trim(),
    phone: normalizePhone(b.phone),
    email: b.email?.trim() || undefined,
    gender: b.gender || "",
    age: b.age || undefined,
    bloodGroup: b.bloodGroup || undefined,
    district,
    area: b.area?.trim() || undefined,
    occupation: b.occupation,
    institution: b.institution?.trim() || undefined,
    interests: [...new Set(b.interests || [])],
    availability: b.availability,
    motivation: b.motivation.trim(),
    experience: b.experience?.trim() || undefined,
  });

  // Saved first; the emails are best effort (admins can still see it in the portal)
  try {
    await emailToBbf(app);
    app.emailedToBbf = true;
    await app.save();
  } catch (err) {
    console.error("Volunteer email to BBF failed:", err.message);
  }
  thankApplicant(app).catch((err) => console.error("Volunteer thank-you email failed:", err.message));

  res.status(201).json({ success: true, application: { id: app._id, name: app.name } });
});

// GET /api/volunteers?status=&q=&page=   Admins
export const listVolunteers = asyncHandler(async (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = 20;
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const q = req.query.q?.trim();
  if (q) {
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ name: re }, { phone: re }, { email: re }, { district: re }, { institution: re }];
  }
  const [rows, total, newCount] = await Promise.all([
    VolunteerApplication.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    VolunteerApplication.countDocuments(filter),
    VolunteerApplication.countDocuments({ status: "new" }),
  ]);
  res.json({ success: true, volunteers: rows.map(toDto), total, page, pages: Math.max(Math.ceil(total / limit), 1), newCount });
});

// PATCH /api/volunteers/:id   { status }   Admins
export const updateVolunteer = asyncHandler(async (req, res) => {
  const app = await VolunteerApplication.findByIdAndUpdate(req.params.id, { $set: { status: req.body.status } }, { new: true });
  if (!app) throw new ApiError(404, "Application not found");
  res.json({ success: true, volunteer: toDto(app) });
});

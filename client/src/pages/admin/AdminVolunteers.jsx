import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { Phone, Mail, MapPin, MailCheck, MailWarning } from "lucide-react";
import { listVolunteers, updateVolunteer } from "../../services/volunteers";
import { parseError } from "../../utils/errors";
import { formatDate } from "../../utils/donors";
import SelectField from "../../components/SelectField";
import Pagination from "../../components/Pagination";
import Spinner from "../../components/Spinner";
import SearchBox from "./SearchBox";
import usePagedList from "./usePagedList";

const INTEREST = {
  child_education: "Child education", winter_clothes: "Winter clothes", festival_relief: "Festival relief",
  disaster_relief: "Disaster relief", patient_support: "Patient support",
  blood_camps: "Blood camps", donor_management: "Donor management", emergency_response: "Emergency response",
  awareness: "Awareness", social_media: "Social media & design", fundraising: "Fundraising",
  event_management: "Events & logistics", tech: "Tech",
};
const AVAIL = { weekdays: "Weekdays", weekends: "Weekends", evenings: "Evenings", anytime: "Any time" };
const OCC = { student: "Student", job: "Job holder", business: "Business", other: "Other" };
const STATUS = {
  new: ["New", "bg-blue-50 text-brand-blue"],
  contacted: ["Contacted", "bg-amber-50 text-amber-800"],
  accepted: ["Accepted", "bg-green-50 text-green-700"],
  declined: ["Declined", "bg-gray-100 text-gray-600"],
};

// BBF volunteer applications. Each is also emailed to BBF; this list is the backup and lets
// the team track who has been contacted.
export default function AdminVolunteers({ onNewChange }) {
  const [filters, setFilters] = useState({ q: "", status: "", page: 1 });
  const params = { page: filters.page };
  if (filters.q) params.q = filters.q;
  if (filters.status) params.status = filters.status;
  const fetcher = useCallback(
    async (p) => {
      const d = await listVolunteers(p);
      onNewChange?.(d.newCount);
      return d;
    },
    [onNewChange]
  );
  const list = usePagedList(fetcher, "volunteers", params);
  const change = (patch) => setFilters((f) => ({ ...f, ...patch, page: 1 }));

  const setStatus = async (v, status) => {
    try {
      const d = await updateVolunteer(v.id, status);
      list.patchRow(v.id, d.volunteer);
      list.reload();
    } catch (err) {
      toast.error(parseError(err).message);
    }
  };

  return (
    <section>
      <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
        <SearchBox placeholder="Name, phone, email, district or institution" onSearch={(q) => change({ q })} />
        <SelectField label="Status" value={filters.status} onChange={(e) => change({ status: e.target.value })}>
          <option value="">All</option>
          {Object.entries(STATUS).map(([k, [label]]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </SelectField>
      </div>

      {list.loading ? (
        <Spinner />
      ) : list.error && !list.stale ? (
        <p className="mt-6 text-sm text-red-600">{parseError(list.error).message}</p>
      ) : (
        <div className={list.stale ? "opacity-60 transition" : "transition"}>
          <p className="mt-4 text-sm text-gray-500">
            {list.total} application{list.total === 1 ? "" : "s"}
          </p>
          <ul className="mt-2 space-y-3">
            {list.rows.map((v) => (
              <li key={v.id} className="rounded-2xl bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-gray-900">{v.name}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS[v.status][1]}`}>{STATUS[v.status][0]}</span>
                  {v.member && <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-600">RoktoLagbe member</span>}
                  <span
                    className={`ml-auto inline-flex items-center gap-1 text-xs ${v.emailedToBbf ? "text-green-700" : "text-amber-700"}`}
                    title={v.emailedToBbf ? "Emailed to BBF" : "The email to BBF failed. Contact this volunteer from here."}
                  >
                    {v.emailedToBbf ? <MailCheck size={14} /> : <MailWarning size={14} />}
                    {v.emailedToBbf ? "Emailed to BBF" : "Email not sent"}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
                  <a href={`tel:${v.phone}`} className="inline-flex items-center gap-1 hover:text-brand-blue">
                    <Phone size={14} className="text-gray-400" /> {v.phone}
                  </a>
                  {v.email && (
                    <a href={`mailto:${v.email}`} className="inline-flex items-center gap-1 hover:text-brand-blue">
                      <Mail size={14} className="text-gray-400" /> {v.email}
                    </a>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={14} className="text-gray-400" /> {[v.area, v.district].filter(Boolean).join(", ")}
                  </span>
                </div>
                <p className="mt-1 text-sm text-gray-500">
                  {[OCC[v.occupation], v.institution, v.age && `${v.age} years`, v.bloodGroup, `Free: ${AVAIL[v.availability]}`, `Applied ${formatDate(v.createdAt)}`]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {v.interests.map((i) => (
                    <span key={i} className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-brand-red">
                      {INTEREST[i]}
                    </span>
                  ))}
                </div>
                <p className="mt-3 whitespace-pre-wrap rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">{v.motivation}</p>
                {v.experience && <p className="mt-2 whitespace-pre-wrap text-sm text-gray-500">Experience: {v.experience}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {Object.entries(STATUS)
                    .filter(([k]) => k !== v.status)
                    .map(([k, [label]]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setStatus(v, k)}
                        className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-700 transition hover:bg-gray-50"
                      >
                        Mark {label.toLowerCase()}
                      </button>
                    ))}
                </div>
              </li>
            ))}
          </ul>
          {list.rows.length === 0 && (
            <p className="mt-2 rounded-2xl bg-white p-8 text-center text-gray-500 shadow-sm">No volunteer applications here.</p>
          )}
          <Pagination page={filters.page} pages={list.pages} onChange={(p) => setFilters((f) => ({ ...f, page: p }))} />
        </div>
      )}
    </section>
  );
}

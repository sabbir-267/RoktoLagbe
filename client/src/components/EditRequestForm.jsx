import { useState } from "react";
import toast from "react-hot-toast";
import { Info } from "lucide-react";
import { updateRequest } from "../services/requests";
import { parseError } from "../utils/errors";
import { PHONE_RE, cleanPhone } from "../utils/phone";
import { localToISO, neededByLimits, toDateTimeLocal } from "../utils/requests";
import { DIVISIONS, DIVISION_NAMES } from "../data/bangladesh";
import FormField from "./FormField";
import SelectField from "./SelectField";
import useT from "../i18n/useT";
import requests from "../i18n/requests";

// The requester edits their open request in place (blood group can't change).
// Only changed fields are sent; the server tells donors who said yes if the hospital,
// district or time changed. Props: request (normalized), onSaved(request), onCancel
export default function EditRequestForm({ request: r, onSaved, onCancel }) {
  const { t, dist } = useT(requests);
  const initial = {
    patientName: r.patientName,
    disease: r.disease,
    unitsNeeded: String(r.unitsNeeded),
    neededBy: toDateTimeLocal(r.neededBy),
    hospital: r.hospital,
    district: r.district,
    contactPhone: r.contactPhone,
    notes: r.notes,
  };
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const { min, max } = neededByLimits();

  const onChange = (e) => {
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
    if (errors[e.target.name]) setErrors((x) => ({ ...x, [e.target.name]: undefined }));
  };

  function validate(changed) {
    const e = {};
    const units = Number(form.unitsNeeded);
    if (form.patientName.trim().length < 2 || form.patientName.trim().length > 80) e.patientName = t("errName");
    // Required, also for older requests posted before the field existed
    if (form.disease.trim().length < 2 || form.disease.trim().length > 120) e.disease = t("errDisease");
    if (!Number.isInteger(units) || units < 1 || units > 20) e.unitsNeeded = t("errUnits");
    if (form.hospital.trim().length < 2 || form.hospital.trim().length > 120) e.hospital = t("errHospital");
    if (!form.district) e.district = t("errDistrict");
    // An unchanged deadline is left alone, even if it has nearly passed
    if (changed.includes("neededBy")) {
      if (!form.neededBy) e.neededBy = t("errNeededBy");
      else if (form.neededBy <= min) e.neededBy = t("errPast");
      else if (form.neededBy > max) e.neededBy = t("errTooFar");
    }
    const phone = cleanPhone(form.contactPhone);
    if (!phone || !PHONE_RE.test(phone)) e.contactPhone = t("errPhone");
    if (form.notes.length > 500) e.notes = t("errNotes");
    return e;
  }

  async function submit(e) {
    e.preventDefault();
    const changed = Object.keys(initial).filter((k) => String(form[k]).trim() !== String(initial[k]).trim());
    const found = validate(changed);
    setErrors(found);
    if (Object.keys(found).length) return;
    if (!changed.length) {
      toast(t("noChanges"));
      onCancel();
      return;
    }

    const body = {};
    for (const k of changed) {
      if (k === "unitsNeeded") body.unitsNeeded = Number(form.unitsNeeded);
      else if (k === "neededBy") body.neededBy = localToISO(form.neededBy);
      else if (k === "contactPhone") body.contactPhone = cleanPhone(form.contactPhone);
      else body[k] = form[k].trim();
    }
    setSaving(true);
    try {
      const data = await updateRequest(r.id, body);
      toast.success(t("toastUpdated"));
      onSaved(data.request);
    } catch (err) {
      const { message, fields } = parseError(err);
      if (fields && Object.keys(fields).length) setErrors(fields);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="mt-4 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("patientName")} name="patientName" value={form.patientName} onChange={onChange} error={errors.patientName} />
        <FormField
          label={t("disease")}
          name="disease"
          value={form.disease}
          onChange={onChange}
          error={errors.disease}
          maxLength={120}
          placeholder={t("diseasePlaceholder")}
        />
        <FormField
          label={t("unitsBags")}
          name="unitsNeeded"
          type="number"
          min={Math.max(1, r.fulfilledUnits)}
          max={20}
          value={form.unitsNeeded}
          onChange={onChange}
          error={errors.unitsNeeded}
        />
        <FormField label={t("hospital")} name="hospital" value={form.hospital} onChange={onChange} error={errors.hospital} />
        <SelectField label={t("common:district")} name="district" value={form.district} onChange={onChange} error={errors.district}>
          <option value="">{t("selectDistrict")}</option>
          {DIVISION_NAMES.map((div) => (
            <optgroup key={div} label={div}>
              {DIVISIONS[div].map((d) => (
                <option key={d} value={d}>
                  {dist(d)}
                </option>
              ))}
            </optgroup>
          ))}
        </SelectField>
        <FormField
          label={t("neededBy")}
          name="neededBy"
          type="datetime-local"
          min={min}
          max={max}
          value={form.neededBy}
          onChange={onChange}
          error={errors.neededBy}
        />
        <FormField
          label={t("contactPhone")}
          name="contactPhone"
          type="tel"
          value={form.contactPhone}
          onChange={onChange}
          error={errors.contactPhone}
        />
      </div>
      <label className="block">
        <span className="text-sm font-medium text-gray-700">{t("notes")}</span>
        <textarea
          name="notes"
          value={form.notes}
          onChange={onChange}
          maxLength={500}
          rows={3}
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
        />
        {errors.notes && <span className="mt-1 block text-xs text-red-600">{errors.notes}</span>}
      </label>

      <p className="flex items-start gap-2 text-xs text-gray-500">
        <Info size={14} className="mt-0.5 shrink-0" />
        {t("editAcceptedNote")}
      </p>

      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-brand-red px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-red-dark disabled:opacity-60"
        >
          {saving ? t("saving") : t("saveChanges")}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={onCancel}
          className="rounded-lg border border-gray-300 px-5 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-60"
        >
          {t("common:cancel")}
        </button>
      </div>
    </form>
  );
}

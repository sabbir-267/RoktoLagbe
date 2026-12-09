import { api } from "./api";

export const getFundSummary = () => api.get("/fund/summary").then((r) => r.data);
export const reportFundDonation = (body) => api.post("/fund/donations", body).then((r) => r.data);
export const getMyFundDonations = () => api.get("/fund/mine").then((r) => r.data);

export const listFundDonations = (params) => api.get("/fund/admin/donations", { params }).then((r) => r.data);
export const reviewFundDonation = (id, body) => api.patch(`/fund/admin/donations/${id}`, body).then((r) => r.data);

export const FUND_PURPOSES = ["where_needed", "thalassemia", "blood_camps", "emergency", "awareness", "platform", "hosting"];

// Lifeline Fund: where people send money. Fill in the real numbers; an account with an empty
// "number" is not shown. When none are filled in, the page says the numbers are coming soon.
//   type: "Personal" | "Agent" | "Merchant" (bKash/Nagad/Rocket), or the bank details in "note"
export const FUND_ACCOUNTS = [
  { method: "bkash", label: "bKash", number: "", type: "Personal" },
  { method: "nagad", label: "Nagad", number: "", type: "Personal" },
  { method: "rocket", label: "Rocket", number: "", type: "Personal" },
  // { method: "bank", label: "Bank transfer", number: "Account no.", note: "Account name, bank, branch, routing no." },
  { method: "bank", label: "Bank transfer", number: "", note: "" },
];

export const QUICK_AMOUNTS = [100, 500, 1000, 5000];

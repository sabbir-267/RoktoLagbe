# Donation confirmation and cancellation

A donation made through a blood request is recorded only when **both sides** confirm it: the
requester and the donor. Either side can also cancel a donation.

## Confirming (two-sided)

1. A donor accepts a request ("Yes, I can donate").
2. After the donation, either side confirms it first:
   - the donor taps **I donated** on the request page, or
   - the requester taps **Confirm they donated** in the donor list (or marks the request
     **fulfilled**, which confirms for every ticked donor).
3. The other side gets a notification ("Please confirm your donation" / "A donor says they
   donated") and sees the pending state on the request page.
4. When the second side confirms, the donation is **recorded**:
   - added to the donor's donation history (or linked to a blood bank record of the same donation),
   - last donation date reset and next eligible date updated,
   - +1 total donations and the leaderboard.

The date set by whoever confirmed first is used. A donor can still open a request after it
was fulfilled or expired, so they can confirm it.

## Taking back a confirmation

- Before it is recorded, either side can **Undo** their own confirmation.
- After it is recorded, either side can **Undo** it within 48 hours. That removes it from the
  donor's history, restores their previous last donation date and notifies the other side.

## Cancelling

Either side can **Cancel donation** for an accepted donor until the donation is recorded
(a recorded donation must be undone first). An optional reason is shared with the other side.

- The donor's answer becomes **Cancelled**, and any confirmation is cleared.
- A booked ride is cancelled and a live trip is stopped.
- The other side is notified; the requester can notify more matching donors.
- The donor is free straight away: the 24-hour alert cooldown ignores requests they cancelled,
  so they are alerted for new matching requests.

## API

`:donorId` is a donor profile id (requester or admin) or `me` (the donor).

| Method | Path | Body | Who |
|---|---|---|---|
| `POST` | `/api/requests/:id/donations/:donorId` | `{ donatedAt? }` | Confirm your side. 200 = waiting for the other side, 201 = recorded |
| `DELETE` | `/api/requests/:id/donations/:donorId` | — | Take back your confirmation, or undo a recorded donation (48 h) |
| `POST` | `/api/requests/:id/donations/:donorId/cancel` | `{ reason? }` (max 200) | Cancel an accepted donation that isn't recorded |

`PATCH /api/requests/:id/status` with `fulfilled` returns
`donations: { recorded, awaitingDonor, failed }`.

Both sides' open pages update live through the `donation:update` socket event
`{ requestId, donorId }`.

Code: `server/src/controllers/requestDonationController.js`,
`client/src/components/DonorMatches.jsx` (requester) and
`client/src/components/DonorDonationCard.jsx` (donor).
Tests: `npm run test:donations`.

# Volunteer riders – free rides for blood donors (design and API contract)

Volunteers with a motorbike, car, CNG, rickshaw or bicycle offer donors a **free ride** to the hospital.
A donor who has **accepted a blood request** sees available riders near them, sends one a ride request,
and only when the rider **accepts** do both sides see each other's name and phone number.
Riders apply, an admin verifies them, and they work from their own **Rider portal**.

Being a rider does **not** change `User.role` (a rider can also be a donor or bank staff/doctor):
the capability is an **approved `RiderProfile`**. Rides are always free – riders never ask for money
(shown in the UI; donors can report through /complaints).

## Models

### RiderProfile (`riderprofiles`)
| field | type | notes |
|---|---|---|
| user | ObjectId User | unique |
| vehicleType | enum | `motorbike`, `car`, `cng`, `rickshaw`, `bicycle` |
| vehicleNumber | String | registration/plate, 2–20 chars, upper-cased; required for motorbike/car/cng, optional otherwise |
| licenseNo | String | driving licence no., 3–30 chars; required for motorbike/car/cng, optional otherwise; **only admins and the rider see it** |
| district | String | required (canonical English district, like donors) |
| area | String | optional ≤ 80 (upazila/area text) |
| location | GeoJSON Point | optional base location `[lng, lat]` (2dsphere index); exact point never shown to others |
| serviceRadiusKm | Number | 1–50, default 10 |
| seats | Number | 1–4, default 1 (motorbike = 1) |
| status | enum | `pending` (default), `approved`, `rejected`, `suspended` |
| reviewNote, reviewedBy, reviewedAt | | admin review |
| isAvailable | Boolean | default false – the rider's "Available now" switch |
| availableUntil | Date | optional; when past, the rider is treated as unavailable (and the switch turns off when next read) |
| completedRides | Number | default 0 |
| timestamps | | |

### RideRequest (`riderequests`)
| field | type | notes |
|---|---|---|
| donor | ObjectId User | the requesting donor |
| rider | ObjectId User | the chosen rider |
| bloodRequest | ObjectId BloodRequest | the request the donor accepted |
| pickup | `{ lat, lng, address }` | lat/lng optional (from the browser / map picker), address text 2–200 required |
| pickupAt | Date | when to be picked up; default now ("as soon as possible"); max 2 days ahead |
| note | String | optional ≤ 300 |
| status | enum | `pending` → `accepted` → `picked_up` → `completed`; or `declined` (rider), `cancelled` (donor or rider, with `cancelReason` ≤ 200), `expired` (no answer within **30 min** of creation – applied lazily on any read/write) |
| acceptedAt, pickedUpAt, completedAt, cancelledAt, respondedAt | Date | |
| cancelledBy | `"donor"` \| `"rider"` | |
| timestamps | | index `{ rider: 1, status: 1 }`, `{ donor: 1, bloodRequest: 1, status: 1 }` |

Rules:
- A donor can ask for a ride only for a blood request where their `matchedDonors[].response === "accepted"`
  and the request is `open` or `in_progress`. Not to themself.
- A donor may have **one open ride request** (`pending|accepted|picked_up`) per blood request.
- A rider must be approved, available (and not past `availableUntil`) and have **no other active ride**
  (`accepted|picked_up`) to receive a request; they may have several `pending` ones.
- A rider can **accept at most one** ride at a time (accept fails with 409 if they already have an active one).
- Closing the blood request (`fulfilled`/`cancelled`/`expired`) cancels its pending/accepted ride requests
  (`cancelledBy: "donor"` is wrong here – use `cancelReason: "The blood request was closed"`, `cancelledBy: null`).

## Privacy / shapes
- `RiderCard` (what a donor sees **before** acceptance): `{ riderId (RiderProfile id), vehicleType, seats,
   area, district, distanceKm|null, completedRides, firstNameInitial }` – e.g. "R." – **no name, phone, plate,
   licence, avatar or exact location**.
- `RiderContact` (after acceptance, for the donor): `{ name, phone, avatar, vehicleType, vehicleNumber, completedRides }`.
- `DonorContact` (for the rider, from the moment they receive a request): `{ name, bloodGroup }`; phone and
  avatar only after the rider accepts.
- `RideView` = `{ id, status, pickup, pickupAt, note, createdAt, acceptedAt, pickedUpAt, completedAt,
   cancelledAt, cancelledBy, cancelReason, expiresAt (createdAt+30min, while pending),
   hospital: { name, district, lat, lng } (from the blood request), bloodRequestId,
   rider: RiderCard | RiderContact, donor: DonorContact }` – contact details per the rules above.
- `RiderOwn` = all RiderProfile fields for the rider/admin (+ `user: { id, name, phone, email }` for admins).

## API (all JSON `{ success, ... }`)

### Riders – `/api/riders`
| method & path | who | notes |
|---|---|---|
| `POST /api/riders/apply` | logged in, must have phone | body `{ vehicleType, vehicleNumber?, licenseNo?, district, area?, latitude?, longitude?, serviceRadiusKm?, seats? }` → 201 `{ rider: RiderOwn }`; 409 if already applied (rejected may re-apply → back to pending) |
| `GET /api/riders/me` | logged in | `{ rider: RiderOwn \| null }` |
| `PATCH /api/riders/me` | approved rider | `{ area?, district?, latitude?, longitude?, clearLocation?, serviceRadiusKm?, seats?, vehicleNumber? }` → `{ rider }` |
| `PUT /api/riders/me/availability` | approved rider | `{ isAvailable: bool, availableUntil?: ISO (future, ≤ 24 h) }` → `{ rider }` |
| `GET /api/riders/available?requestId=&lat=&lng=` | donor who accepted that request | `{ riders: [RiderCard], hospital }`: approved + available + no active ride, not the caller. Distance from `lat/lng` (the donor's position) if given, else from the donor's saved area, else from the hospital pin; within each rider's `serviceRadiusKm` when both points are known, otherwise same district. Sorted by distance (unknown last), then completedRides desc; max 20. |

### Rides – `/api/rides`
| method & path | who | notes |
|---|---|---|
| `POST /api/rides` | donor (rules above) | `{ requestId, riderId (RiderProfile id), pickup: { address, lat?, lng? }, pickupAt?, note? }` → 201 `{ ride: RideView }`. Notifies the rider. Limit 10/hour/user. |
| `GET /api/rides/mine?requestId=` | donor | the donor's rides (newest first, max 50), optionally for one blood request → `{ rides: [RideView] }` |
| `GET /api/rides/rider` | approved rider | `{ incoming: [pending], active: [accepted|picked_up], history: [last 50 others] }` |
| `GET /api/rides/:id` | the donor, the rider, admin | `{ ride: RideView }` |
| `POST /api/rides/:id/accept` | the rider | pending only, atomic; 409 if not pending or rider already has an active ride → donor notified with rider's contact |
| `POST /api/rides/:id/decline` | the rider | pending only → donor notified ("choose another rider") |
| `POST /api/rides/:id/picked-up` | the rider | accepted → picked_up |
| `POST /api/rides/:id/complete` | the rider | picked_up (or accepted) → completed; `completedRides` +1; donor notified with a thank-you |
| `POST /api/rides/:id/cancel` | donor or rider | `{ reason? }`; pending/accepted/picked_up → cancelled; the other side notified |

### Admin – `/api/admin`
| method & path | notes |
|---|---|
| `GET /api/admin/riders?status=&q=&page=` | `{ riders: [RiderOwn + user], total, page, pages }` |
| `PATCH /api/admin/riders/:id` | `{ status: approved|rejected|suspended, reviewNote? }` → notifies the applicant; suspending also sets `isAvailable=false` and cancels their pending/active rides |
| `GET /api/admin/stats` | adds `stats.riders = { approved, pending, availableNow }` and `stats.rides = { active, completed }` |

### Account info
`GET /api/auth/me` (and login replies) add `riderStatus: null | "pending" | "approved" | "rejected" | "suspended"`.

## Notifications & live updates
- Notification type **`ride`** (add to the enum), `link` = `/rider-portal` for the rider, `/requests/<bloodRequestId>` for the donor.
  - Rider: "New ride request from <first name> (<blood group>) to <hospital>".
  - Donor: "<rider name> accepted your ride request" / "…declined…, choose another rider" / "…cancelled…" / "Ride completed – thank you!".
  - Rider: "<donor first name> cancelled the ride request".
  - Applicant: approved / rejected / suspended (like doctors).
- Also emit socket `ride:update` `{ ride: RideView }` to both the donor and the rider (`emitToUser`) after every change,
  plus the usual `notification:new` (the client plays the notification sound).

## Client
- **Request page, accepted donor** (`client/src/pages/RequestDetail.jsx`, next to the existing "Going to donate?"
  `DonorTripCard`): a **"Need a free ride?"** card.
  - No open ride: "Find a volunteer rider" → pickup (Use my location / type address; optional time "Now" or a time;
    note) → list of `RiderCard`s ("Motorbike · 2.3 km away · 12 free rides · Rider R.") each with "Request ride".
  - Pending: "Waiting for the rider to accept" + time left (30 min) + Cancel.
  - Accepted / picked up: rider name, photo, phone (Call / WhatsApp), vehicle + plate, status, Cancel; reminder
    "Rides are free – never pay".
  - Declined / expired / cancelled: message + "Choose another rider".
  - Live via socket `ride:update`.
- **Become a rider** page `/riders/join` (logged in): explanation, application form (vehicle type, number, licence,
  district, area, optional base location with the existing `LocationPicker`, radius, seats) or application status.
- **Rider portal** `/rider-portal` (approved riders only; others are sent to `/riders/join`):
  - Big **Available now** switch, optional "until" time; current status line.
  - **Incoming requests** (pending): donor first name + blood group, pickup address + distance, hospital, pickup time,
    note, time left; Accept / Decline.
  - **Active ride**: donor name + phone (Call/WhatsApp), pickup + hospital with "Open in Google Maps" directions links,
    buttons Picked up → Completed, Cancel.
  - **History** and stats (completed rides); **Profile** tab to edit area/location/radius/seats/plate.
  - Live via `ride:update` + `notification:new`.
- **Navbar**: account menu "Rider portal" when `riderStatus === "approved"`; footer "Become a volunteer rider".
- **Admin portal**: "Riders" tab (applications + list, approve/reject/suspend with note) – English like other admin tabs.
- Notifications of type `ride` (icon e.g. `Bike`).
- All user-facing text English + Bangla.

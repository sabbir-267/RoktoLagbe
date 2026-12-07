# Book a Ride

Gets an accepted donor to the hospital with Uber or Pathao.

- **The requester** can book a ride for any donor who accepted their request.
- **A donor** can book their own ride from the request page.

Neither Uber nor Pathao offers a public booking API, so the ride is booked and paid for in their app. RoktoLagbe opens the app with the hospital filled in where possible. It then records the booking: app, driver, vehicle, pickup and time. That way the other person knows a ride is coming.

## Where it appears

On the request page (`client/src/pages/RequestDetail.jsx`), only while the request is open or in progress:

| Who | Component | What they can do |
| --- | --- | --- |
| Requester | `components/ride/RequesterRidesPanel.jsx` | One row per accepted donor. Each row has: <ul><li>Book a ride: open Uber or Pathao, then save the details.</li><li>Edit or cancel their own booking.</li><li>See a booking the donor made themselves.</li></ul> |
| Accepted donor | `components/ride/DonorRideCard.jsx` | <ul><li>See a ride booked for them, with a "Call driver" button.</li><li>Say "I don't need this ride".</li><li>Or open Uber or Pathao themselves and save their own booking.</li></ul> |

## Opening the apps (`client/src/utils/rideLinks.js`)

- **Uber:** the official universal link `https://m.uber.com/ul/?action=setPickup&dropoff[latitude]=…&dropoff[longitude]=…&dropoff[nickname]=…`.
  - When the request has a hospital pin, the destination is filled in.
  - A donor's link also sets `pickup=my_location`.
  - The requester's link leaves the pickup for them to choose: the donor's address. In Uber they can use "Switch rider" so the driver calls the donor.
- **Pathao:** has no public deep link that takes a destination.
  - On Android the button opens the Pathao app (package `com.pathao.user`), or the Play Store if the app isn't installed.
  - Everywhere else it opens pathao.com.
  - The hospital address is copied to the clipboard so it can be pasted as the destination.

## Data

Each booking is stored as `matchedDonors[].ride` on the `BloodRequest`:

| Field | Values |
| --- | --- |
| `bookedBy` | `requester` \| `donor` |
| `provider` | `uber` \| `pathao` \| `other` |
| `status` | `booked` \| `cancelled` |
| `driverName`, `driverPhone`, `vehicle`, `pickupAddress`, `pickupAt`, `note` | All optional |
| `bookedAt`, `updatedAt`, `cancelledAt`, `cancelledBy` | Set by the server |

## API (`server/src/controllers/rideController.js`)

| Method and path | Who | Notes |
| --- | --- | --- |
| `GET /api/requests/:id/rides` | Requester, admin, accepted donor | <ul><li>Requester and admin: every accepted donor with their `ride` (or `null`) and phone.</li><li>Donor: only their own entry.</li><li>Also returns the hospital name, district and pin.</li></ul> |
| `PUT /api/requests/:id/rides/:donorId` | Requester | Books or updates a ride for that donor. `:donorId` is a donor profile id. Returns 201 for a new booking and 200 for an update. |
| `PUT /api/requests/:id/rides/me` | Accepted donor | Books or updates their own ride. |
| `DELETE /api/requests/:id/rides/:donorId` or `/me` | As above | Cancels the booking. |

**Request body** for `PUT`:

- `provider` (required);
- `driverName` (max 60 characters);
- `driverPhone` (digits, spaces, dashes and an optional `+`);
- `vehicle` (max 80);
- `pickupAddress` (max 200);
- `pickupAt` (ISO date, within the next 7 days);
- `note` (max 300).

**Rules:**

- A ride can only be booked for a donor who **accepted**, while the request is open or in progress. Otherwise the API returns 409.
- Each donor has one live booking. Whoever booked it can change it.
  - The requester cannot replace or cancel a ride the donor booked (409 or 403).
  - The donor must cancel the requester's booking before booking their own (409).
  - The donor can always cancel any ride booked for them.
- Every change notifies the other person:
  - a `request_update` notification;
  - a `ride:update` socket event to both people, with `{ requestId, donorId, ride }`.
- Rides never appear in the public request details.
- Booking and cancelling are rate-limited per user: 30 per hour by default, or the value of `RIDE_BOOK_LIMIT`.

## Tests

`npm run test:ride` (live; the API must be running). It has 43 checks covering:

- permissions;
- validation;
- each side booking, updating and cancelling;
- notifications;
- closed requests;
- that rides don't leak into the public request details.

# Web push: notifications on phones and computers

What happens to a push from the moment we send it, from the standards and from Apple's, Google's and Mozilla's own pages. The mock (`server/mocks/push.ts`) is built from this page: change both together.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. No push was sent.
- **Compared with:** the standards themselves: RFC 8030, 8291 and 8292. Those don't change. Apple, Google and Mozilla don't seem to publish a machine-readable description, so their pages have to be read again now and then.
- **Where HQ does this:** `server/notifications/push.ts` and `devices.ts`, `public/sw.js`, `push-device.tsx` in the notification settings, and the package `web-push`. Where mocks are on, `push.ts` hands the mock the same request `web-push` would send.
- **How to read it:** a fact ends with its source, such as [P1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.

## Who we're talking to

Not one service. **Each browser gives us an address at its own maker's push service:** Apple's for Safari and iPhones, Google's for Chrome, Mozilla's for Firefox, Microsoft's for Edge. They follow the same standard and differ in the details, so the mock has more than one behavior.

## The short version

1. **201 means the push service took it,** not that the phone got it [P1].
2. **A 404 or 410 means that device is gone:** forget it [P1, P4, P6].
3. **Apple has rules the others don't:** don't make a new sign-in token more than once an hour, always give a time to live above zero, and always show something, or it takes the permission away [P5].
4. **A changed key pair ends every subscription.** They answer 403 [P2], or Apple's `VapidPkHashMismatch` [P5].

## The workflow, in order

1. The member presses a button. The browser asks them for permission.
2. The browser makes a subscription with our public key: an address and two keys for this device. We save them.
3. We encrypt the message with those keys, sign with our private key, and send it to that address.
4. The push service keeps it until the device is reachable, or until its time is up.
5. The browser wakes our service worker, which shows the notification.

## Request: send a push

`POST` to the address the browser gave us [P1]. **HQ** does it through `web-push`.

| We send | Meaning |
|---|---|
| The message, encrypted | Title, text, link and tag. Every service takes 4,096 bytes once encrypted, which leaves at most 3,993 for ours [P1, P3]. **HQ** cuts the text at 500 characters |
| `Authorization: vapid ...` | A signed token saying who we are. It names the push service, a contact address, and an end at most 24 hours away [P2]. Apple says to refresh it at most once an hour [P5]. **HQ** keeps one for each push service, uses it for up to 6 hours, and makes it good for 12 more (`server/notifications/push-token.ts`) |
| `TTL` | Seconds to keep it for a device that's off. Required [P4, P6]. The service may shorten it [P1]. Apple keeps it for 30 days at most [P5]. **HQ** uses a day, or until the words stop being true, and never less than 1 second |
| `Urgency` | `very-low`, `low`, `normal` or `high`. Without it, `normal` [P1] |
| `Topic` | A new one replaces one still waiting with the same topic. At most 32 characters: letters, digits, `-` and `_` [P1]. **HQ** uses one for each event |

**What comes back:** 201, with the message's address in `Location` [P1]. Apple adds `apns-id`, its own number for the request [P5]. Mozilla doesn't support receipts [P6]. **So nobody tells us whether a push was seen.**

The standard's example [P1]:

```
HTTP/1.1 201 Created
Date: Thu, 11 Dec 2014 23:56:55 GMT
Location: https://push.example.net/message/qDIYHNcfAIPP_5ITvURr-d6BGt
```

**How long HQ waits:** 10 seconds for each device.

## Errors

| Status | Meaning | What to do | What HQ does | What a person notices |
|---|---|---|---|---|
| 400 | A header is wrong [P4]. Apple also: `BadTtl` when the time to live is missing or **not above zero**, `BadUrgency`, `BadWebPushTopic`, `BadWebPushRequest` [P5] | Fix it. Repeating won't help | Doesn't send this one again, and reports it | No push. The notification is still in the app |
| 401 | The signed token is missing or wrong [P2, P6] | Fix the keys | The same. The device stays on the list, so it works again once the keys are right | No pushes until the keys are fixed |
| 403 | The signed token is wrong, or our key isn't the one the device subscribed with [P2, P5] | If the keys changed, the member has to turn push on again | As for 401. Each device keeps the key it subscribed with, and isn't sent to with another one | No push on that device. When the key was changed, the settings offer to turn push on again there |
| 404 | The subscription ran out. The standard's answer for it [P1, P4] | Forget the device | Forgets it | No more pushes on that device until they turn it on again. Usually they removed it themselves |
| 410 | The subscription has ended [P4, P5, P6] | Forget the device | Forgets it | The same as 404 |
| 413 | Too big [P1, P5, P6] | Send less | As for 400 | No push. Ours are too short for it to happen |
| 429 | Too many. To this device, for Apple [P5]. Should say how long to wait, in `Retry-After` [P1, P6] | Wait that long | Tries again, until the notification is two days old | The push is late |
| 500, 502, 503 | Their trouble [P5, P6] | Wait and try again | As for 429 | The push is late, or never comes if its time runs out first |

**Example answers** are in [`server/mocks/answers/web-push/`](../../server/mocks/answers/web-push/), one file for each case, and `examples/README.md` says which are the service's own. 

**About "What a person notices":** read from the code of HQ's screens, not seen running.

- Apple's body is JSON with a `reason`, such as `BadJwtToken`, `VapidPkHashMismatch`, `PayloadTooLarge` or `TooManyRequests` [P5].
- Mozilla's is JSON with a `code` and its own `errno`: 103 for a subscription that ran out, 105 and 106 for others that are gone, 109 for a bad token, 201 for "wait and try again" [P6]. Its list also has 104 for too large, 111 and 112 for a missing and a wrong `TTL`, and 113 for a wrong `Topic`. It gives 103 the status 410, and its own example shows it with 404 [P6].

**Unknown**
- Which status goes with each of Apple's reasons. Its page lists both, without joining them. *Find out:* send one push to a test iPhone with each mistake.
- How Google's service answers a web push, beyond the standard. Its own page describes its other interface, and says to wait for `Retry-After`, or at least 60 seconds, after a 429 [P7].
- Whether Mozilla's 4,028 characters count the message before or after it's encrypted.
- Anything about Microsoft's service. None of these pages covers it.
- What `web-push` gives us for each: it reports any status outside 200 to 299 as an error with `statusCode` and the body, which HQ can read.

## What the member sees

- One notification for each push, on every device where they turned it on.
- **Safari doesn't allow a push that shows nothing.** If the page's worker doesn't show it straight away, Safari takes the permission away [P5]. **HQ** always shows one.
- On an iPhone, push works only for a web app added to the Home Screen, from iOS 16.4. On a Mac, from Safari 16 on macOS 13 [P5].
- Safari wants the browser's question, and the subscription, to come **immediately from the button press** [P5].

## When an answer is lost

The service may have taken the push. Sending again can show it twice. **HQ** gives each notification a tag, so a second copy replaces the first on the screen, and a device that already got it is skipped when the job runs again. A repeat can still make the phone buzz again. **Unknown:** whether it does.

## Limits

- Apple: at most 100 unanswered requests at once on one connection. The number kept for a device that's off is limited, and not stated [P5].
- Mozilla: at most 4,028 characters of data [P6].
- A service may end the subscription of a device that gets too many [P1].

## The mock

`server/mocks/push.ts`, on the dev site and on a computer with `APP_MOCKS=1`. Its page is `/test/mocks`.

**A made-up device** is an address at one of the four makers and a pair of keys, which the mock keeps. The page turns push on for a member as their browser would, turns the device off and on, and removes push there. It opens each push with the device's keys and shows its title, text and address, so a test can read what the member would.

**It checks** the signed token (its signature, who it's for, its end and its contact), the key the device subscribed with, `TTL`, `Urgency`, `Topic` and the size, and answers in each maker's own words. A push for a device that's off waits, until it's back, its time runs out or a newer one with the same topic replaces it. It counts the signed tokens each device saw in the last hour, and shows them without refusing any.

**It plays:** a subscription that ran out or ended, refused, HQ's token refused, another key, too large, too many and unavailable (both with `Retry-After`), service down, no answer, and a lost answer (the push is kept).

**Guesses:** the status with each of Apple's reasons, all of Microsoft's answers, that Google answers as the bare standard does, that Mozilla's limit counts the encrypted message, what Mozilla says to a wrong `Urgency`, and a wait of 60 seconds.

**It doesn't:** wake a real browser. One that turns push on here subscribes at its maker with the mock's made-up key, and HQ's first push to it is answered "ended", so HQ forgets it. What a real phone does with a push can only be seen on one.

## Sources

Read on 2026-12-23.

| | Page | Updated |
|---|---|---|
| P1 | [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030), the push standard: sections 5, 7.2, 7.3 and 8.4 | 2016-12 |
| P2 | [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292), who's sending (VAPID): sections 2 and 4.2 | 2017-11 |
| P3 | [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291), encryption: section 4 | 2017-11 |
| P4 | Google: [The Web Push Protocol](https://web.dev/articles/push-notifications-web-push-protocol) | not shown |
| P5 | Apple: [Sending web push notifications](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) | not shown |
| P6 | Mozilla: [Autopush, sending](https://mozilla-services.github.io/autopush-rs/http.html) and [its error codes](https://mozilla-services.github.io/autopush-rs/errors.html) | not shown |
| P7 | Google: [Sending at scale with Firebase Cloud Messaging](https://firebase.google.com/docs/cloud-messaging/scale-fcm). About its own interface, not web push | not shown |

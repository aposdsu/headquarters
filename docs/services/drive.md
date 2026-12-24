# Google Drive: shared files

What Google does with each request the app makes for shared files, event files and minutes. The mock of Drive is built from this page: see [The mock](#the-mock).

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. No file was touched.
- **Compared with:** Google's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/drive/v3/rest) of the API, `drive:v3` revision 20261215. It lists requests, fields and permissions, not errors.
- **How to read it:** a fact ends with its source, such as [D1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `server/shared-files/` (`drive.ts`, `uploads.ts`, `picture.ts`, `viewer.ts`), `server/links/check.ts`, `lib/drive-upload.ts` and `lib/google-picker.ts`.

## The short version

1. **We only see files that were made or picked through the app** [D3]. Everything else answers "not found", even when it's there.
2. **"Not found" means "you can't see it" as often as "it's gone"** [D1].
3. **A big file goes straight from the browser to Google,** and can carry on after a break for up to a week [D2].
4. **403 has more than twenty meanings** [D1], from "you may not change this file" to "the Drive is full". The reason in the body tells them apart.
5. **A link anyone can open can be read with our API key,** without anyone signing in. Google says so [D4].

## The workflows

**Upload a file**
1. Our server asks Google to start an upload (request 1), and gets an address for it.
2. The browser sends the file there (request 2), and carries on from where it stopped after a break.
3. Our server reads the file (request 3), lets anyone with the link see it (request 4), and marks it as added.
4. Cancelling ends the upload, and puts the file in the trash if it had already arrived.

**Share a file from someone's own Drive:** they sign in to Google in a small window and pick it. With that short permission our server reads it, and shares it if needed.

**Add a link:** our server reads the file with the API key, and also opens the page as a stranger would.

## The requests

All addresses start with `https://www.googleapis.com`. HQ has `drive.file`.

| | Call | Address | Permission | We send | Where |
|---|---|---|---|---|---|
| 1 | Start an upload | `POST /upload/drive/v3/files?uploadType=resumable`, or `PATCH .../{id}` for a new version | `drive`, `drive.appdata`, `drive.file` [D5] | Name, folder, type and our own mark. Headers: size, type, and `Origin` | `startUpload` |
| 2 | Send the file | `PUT` to the address Google gave | None | The bytes, with `Content-Range` | `lib/drive-upload.ts` |
| 3 | Read a file's details | `GET /drive/v3/files/{id}` | `drive.file` and others, or the API key for a public file [D4, D5] | `fields`, `supportsAllDrives=true`, and the link's resource key when it has one | `readDriveFile`, `readUpload` |
| 4 | Let anyone with the link see it | `POST /drive/v3/files/{id}/permissions` | `drive`, `drive.file` [D5] | `{"type": "anyone", "role": "reader"}` | `shareWithAnyone`, `shareUpload` |
| 5 | Change or trash a file | `PATCH /drive/v3/files/{id}` | `drive.file` and others [D5] | Our mark, `trashed` | `shareUpload`, `giveUpUpload` |

### 1 and 2: uploading

- **Starting** answers 200 with an empty body, and the address in `Location` [D2]. The address works for a week.
- **Sending:** 200 or 201 with the file's details when it's all there. 308 when there's more to send, with `Range: bytes=0-42` for what arrived. No `Range` means nothing did [D2].
- **After a break:** send an empty `PUT` with `Content-Range: bytes */<size>` to ask how far it got, and go on from the next byte [D2].
- **In pieces:** each has to be a multiple of 256 KB, except the last [D2].
- **Anything 4xx, 403 included:** start again from the beginning. **5xx:** ask how far it got, and go on [D2].

**HQ** does all of this. It holds back the last piece of a new version, because Drive's file changes when that arrives.


### 3: a file's details

- `owners` is missing for anything in a shared drive, and `driveId` is only there for those [D5].
- `appProperties`, our own mark, can be read only by our app, and never with an API key [D5].
- Without `supportsAllDrives=true`, a file in a shared drive answers 404 [D1].
- Anyone who could see a trashed file still can, until it's deleted for good [D5]. So `trashed` has to be looked at.

### 4: anyone with the link

- Nobody is emailed: Google doesn't allow a notice for `anyone` [D5].
- **Unknown:** whether asking twice gives the same result. *Find out:* do it twice.

### The picker

Google's own window, from two of Google's scripts [D4].
- **A list with shared drives shows nothing else** [D9]. HQ gives the picker two lists, one of the person's own Drive and one of the shared drives. Until this was found it gave only the second, so nobody could pick a file of their own.
- The app's number (`setAppId`) has to be the same project's, so that the picked file is given to us [D4].
- Google's guide always sets a developer key too. HQ doesn't. **Unknown:** whether the picker needs it with a permission like ours. *Find out:* open it once with a real account.
- With `drive.file`, small pictures of files can't be shown, and Google recommends the list view [D4].
- A picked folder: Google says `drive.file` covers files the person "opens with or shares with the app while using the Google Picker" [D3]. **Unknown:** that this includes putting new files in a picked folder, in a shared drive. Uploads depend on it. *Find out:* choose the folder in settings and upload one file.

## Errors

| Status, reason | Meaning [D1] | What to do | What HQ does | What a person notices |
|---|---|---|---|---|
| 400 `badRequest` | Something in the request is wrong | Fix it | Fails | "Google didn't answer. Try again in a minute." |
| 401 `authError` | The token is invalid | A new one, or connect again | Fails. The files account has to be connected again | "HQ can't upload files right now. Ask an admin to reconnect the files account in Settings." |
| 403 `appNotAuthorizedToFile` | The person never gave this file to our app | Have them pick it | Fails. What it says depends on the step | A new file: "HQ can't add files to its folder anymore. Ask the system admin to choose it again." A new version: "Google won't let HQ change this file.", with who can fix it, or to add the version as a new file. Sharing: "Google won't let HQ share this file with anyone who has the link." |
| 403 `insufficientFilePermissions` | They can see it but not change it | Ask the owner | The same | The same. For a file someone picked from their own Drive: "It asks people to sign in." |
| 403 `storageQuotaExceeded` | **The account's Drive is full** | Make room | Fails | "The chapter's Google storage is full. Ask whoever manages the chapter's Google Workspace to make room." |
| 403 `teamDriveFileLimitExceeded` | The shared drive has its most files | Make room | Fails | "The chapter's shared drive has as many files as Google allows. Ask whoever manages the chapter's Google Workspace to clear some out." |
| 403 `sharingRateLimitExceeded` | Too much sharing in a short time | Wait | Fails | "Google is getting too many files from HQ at once. Try again in a few minutes." |
| 403 `domainPolicy` | A Workspace admin turned Drive apps off | Ask them | Fails | "Google Workspace doesn't let HQ use Drive. Ask whoever manages the chapter's Google Workspace to allow it." |
| 403 `userRateLimitExceeded`, 403 or 429 `rateLimitExceeded` | Too fast | Wait longer each time | Asked once, then fails | The same as for sharing too fast |
| 404 `notFound` | **They can't see it, or it isn't there** | Check who's asking | Not found. For a new file, it's the folder | A new file: "HQ can't add files to its folder anymore. Ask the system admin to choose it again." For a link: that it can't be opened |
| 500, 502, 503, 504 | Google's own trouble | Wait longer each time | Fails | "Google didn't answer. Try again in a minute." |

**Example answers** are in `server/mocks/answers/drive/`. `examples/README.md` says which are Google's own.

**Other things HQ says about uploads**
- "Uploads aren't set up yet. Ask the system admin to choose where HQ keeps them." Only when the files account was never connected, or no folder was ever chosen. Google isn't asked.
- "HQ can't upload files right now. Ask the system admin to fix it." When a setting is missing or wrong, or when the Drive API is off in our own Google project (403 `accessNotConfigured`, which isn't on Google's list of Drive errors).
- Where a link would do, the words end with "You can attach a link instead."

**About "What a person notices":** read from the code of HQ's screens, not seen running.

**How long HQ waits:** 8 seconds for a file's details or sharing, and 4 for each step of an upload, asked once. In the browser, 15 seconds without any progress counts as a broken connection.

## Addresses that aren't in Google's API

HQ also uses these. None of them is on the pages here, so **they can change without notice**:

| Address | For |
|---|---|
| `drive.google.com/thumbnail?id=&sz=` | The picture of a file. The API has `thumbnailLink`, which lasts hours [D5] |
| `docs.google.com/viewer?embedded=true&url=` | Showing a PDF from elsewhere |
| `.../preview` | Showing a Drive file inside our page |
| A file's page opened as a stranger | Whether a link opens for anyone |

If one stops, members see an icon instead of a picture, or "no preview". Links still open.

## When an answer is lost

| Call | What to do |
|---|---|
| Start an upload | Start again. The first address is never used, and nothing appears in Drive |
| The last piece | Ask how far it got: a finished upload answers with the file [D2]. HQ does |
| Share, change, trash | Do it again. The result is the same |

## Limits

| Limit | Amount | Source |
|---|---|---|
| Speed, per account | 325,000 units a minute. Reading costs 5, changing 50 | [D6] |
| Uploads, per account | 750 GB a day | [D6] |
| One file | 5 TB | [D6] |
| A shared drive | 1 million items, those in the trash too | [D7] |

We're nowhere near any of these. Shared drives need an edition that has them [D8]. **Unknown:** whether ours does. Google's page names Business Standard, Business Plus, Enterprise and Education, and doesn't name Nonprofits. *Find out:* see if Drive shows "Shared drives".

## The mock

`server/mocks/drive.ts`, on the dev site and on a computer with `APP_MOCKS=1`. Its page is `/test/mocks`: the files HQ made or was given, with what can happen to each in Drive (trashed, deleted, shared, no longer shared), and two links to add in HQ, one that opens for anyone and one that's private.

**What's there:** everyone who signs in has the same made-up files: a private Sheet and Doc, a PDF anyone can open, someone else's Doc they may not change, a folder, and a folder in the chapter's shared drive. It keeps a file's details and never its bytes.

**The browser uploads to HQ,** at `/test/mocks/outside/` followed by Google's own address, as with R2, so the content security policy is the same everywhere. It answers 404 where mocks are off. On the dev site, Vercel refuses a request over 4.5 MB, so a bigger file can be tried only on a computer.

**The picker** is a script of HQ's own at `/test/mocks/picker`, in place of Google's two. Its windows say they're a mock, take only made-up addresses, and can also be closed, be blocked by the browser, or never answer.

**It refuses by itself:** a file never picked for HQ or picked with another project's number, one in a shared drive without `supportsAllDrives`, a change to someone else's file, a private file asked for with the API key, a wrong key, a piece that isn't a multiple of 256 KB or doesn't follow the last one, a page at another address than HQ's, and an upload after a week.

**It plays:** every error above but 429, which HQ treats as the 403, no answer, a lost answer (the change is made), an upload that stops partway, one whose last answer is lost, and one that ran out.

**Guesses:** that a picked folder takes new files and one in the trash doesn't, what cancelling an upload answers (499, as Google's storage service does), that a piece from the wrong place gets 400, the words and status when Drive is off in our own project, and that a list without shared drives leaves their files out.

**It doesn't:** show a file. "Open" and the preview still go to Google, which doesn't know a made-up file. It doesn't ask for a file's resource key or count toward the limits.

## To find out once

One file through every step with the real files account: choose the folder, upload, share, open the link signed out, new version, cancel. That settles the folder, the developer key, and whether we have shared drives.

## Sources

Read on 2026-12-23.

| | Page | Updated |
|---|---|---|
| D1 | [Resolve errors](https://developers.google.com/workspace/drive/api/guides/handle-errors) | 2026-12-11 |
| D2 | [Upload file data](https://developers.google.com/workspace/drive/api/guides/manage-uploads) | 2026-09-03 |
| D3 | [Choose Drive permissions](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) | 2026-09-03 |
| D4 | [Integrate the Google Picker](https://developers.google.com/workspace/drive/picker/guides/web-picker) | 2026-11-18 |
| D5 | Drive API's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/drive/v3/rest), revision 20261215 | 2026-12-15 |
| D6 | [Drive quotas](https://developers.google.com/workspace/drive/api/guides/limits) | 2026-12-12 |
| D7 | [Shared drive limits](https://support.google.com/a/answer/7338880) | not shown |
| D8 | [About shared drives](https://developers.google.com/workspace/drive/api/guides/about-shareddrives) | 2026-12-11 |
| D9 | [The picker's `setEnableDrives`](https://developers.google.com/workspace/drive/picker/reference/picker.docsview.setenabledrives), read on 2026-12-24 | not shown |

Google's developer pages are under CC BY 4.0 and their code samples under Apache 2.0, so the examples can be kept with a credit.

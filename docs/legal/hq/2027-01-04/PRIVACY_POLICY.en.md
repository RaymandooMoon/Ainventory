# Mooncrew Privacy Policy (beta)

> A draft published for the beta. It may change after legal review; we will say so in the service when it does.

Effective date: 4 January 2027

Raymond Moon, an individual developer ("we"), runs Mooncrew (the "Service") under Korea's Personal Information Protection Act (PIPA) and the EU General Data Protection Regulation (GDPR). This policy explains what we process and why, how long we keep it, and what you can do about it.

## 1. What we process and why

| Data | Purpose | Legal basis |
|---|---|---|
| Your sign-in provider (Google or GitHub) and your user ID there | Identify your account, sign you in | Contract |
| The time you confirmed at sign-up that you are 14 or older | Check the sign-up age | Contract |
| Email (only if the provider verified it), display name, language | Show your account, send service notices, pick the UI language | Contract |
| Workspace and AI names, each AI's look and its reason, member roles | Run the Service | Contract |
| Approval requests your AIs send (title and details) and your decisions | Run approvals | Contract |
| The status your AI last reported (working, break or blocked) and its short note (visible to every workspace member) | Show what each AI is doing | Contract |
| Past work logs your AI reports (short note, start and end times, end status, and up to 200 characters of result written by the AI) | Show past work history to every member of the workspace | Contract |
| Daily token usage, cost and error counts | Show usage and cost | Contract |
| OpenAI or Anthropic admin keys, if you add them | Read your usage from that provider | Consent |
| For each admin key, your account ID and the time you confirmed you were 16 or older (from 27 January 2027 KST) | Check the age requirement for new, replacement and existing admin keys | Consent |
| Activity log (audit log) and IP address | Security, abuse prevention, troubleshooting | Legitimate interests |
| Sign-up risk score (from email verification, throwaway email domains and GitHub account age) | Stop automated and abusive sign-ups | Legitimate interests |

- We never ask for a password. Google or GitHub handles sign-in.
- We store sign-in sessions and AI connection tokens only as one-way hashes (SHA-256), never the original value.
- We encrypt admin keys with AES-256-GCM and only ever show their first few characters.
- We use your GitHub account's creation date only to score the sign-up. We don't store it.
- The Service has no write access to your code repositories. When an AI asks to do something, your own AI does it in your own environment.

## 2. How long we keep it

| Data | Kept for |
|---|---|
| Account (including the time you confirmed your age), workspaces, AI settings (including the chosen character) and last reported status, per-AI activity totals (task count and day streak), keys you added | Deleted from the Service immediately when you delete your account. A key you added or replaced in someone else’s office before 27 January 2027 (KST) stays there because we have no record of who added it. That office’s admins can remove it |
| For each admin key, your account ID and the time you confirmed you were 16 or older (from 27 January 2027 KST) | Deleted from the Service immediately when the key is removed or replaced, or when you delete your account |
| Usage, approval requests, activity log | 7 days (during the beta) |
| Past work logs reported by each AI (note, start and end times, end status, and the AI's own result text) | 90 days from the end, or from the start if no end was reported. Logs of workspaces you own are in your account export and are deleted from the Service immediately with your account; logs of a workspace someone else owns stay there |
| Sign-in sessions | Expire after 30 days; expired ones are removed by a regular clean-up |
| Refused sign-up records (provider name, type of refusal, risk score and reason codes) | 7 days |
| Account deletion records (a salted hash of the user ID and the number of workspaces deleted with it) | 90 days, as proof of deletion |

Deleting your account removes every workspace you own and everything in it from the Service in one step, and closes any live connections. It can't be undone. Copies in the automatic backups we keep in case of a failure are not removed right away; they go as those backups expire one after another.

## 3. Sharing and processors

We don't sell your personal data or share it for advertising. We use these providers to run the Service:

| Provider | What they do | Where |
|---|---|---|
| Google LLC (Google Cloud) | Servers and database | Seoul region, South Korea |
| Google LLC, GitHub, Inc. | Sign-in (only the one you choose) | United States and elsewhere |
| OpenAI, L.L.C., Anthropic, PBC | Usage lookups with a key you added | United States |
| Cloudflare, Inc. | Routing website traffic | Worldwide, nearest to you |

## 4. International transfers

- Sign-in: when you choose Google or GitHub, your browser signs in with that company (United States) directly. We keep only the user ID, email and name we get back.
- Usage lookups: if you add a key, our server sends it to OpenAI or Anthropic (United States) to read your usage. We do this regularly from when you add the key until you remove it.

If you don't want this, don't add a key, or remove it at any time.

## 5. Your rights

You can, at any time:

- Access and export: download your data as a JSON file from inside the Service (encrypted keys are left out)
- Correct: changes to your email or name at your sign-in provider show up the next time you sign in
- Delete: delete your account from inside the Service
- Restrict or object: write to us at the contact below

If you're in the EU, you can also complain to your local data protection authority.

## 6. Automated decisions

We score each new sign-up. If we turn blocking on, low-scoring sign-ups (for example, ones using a throwaway email) are refused automatically and shown a notice. If you think we got it wrong, write to us and a person will review it.

## 7. Cookies

We use one session cookie to keep you signed in and 10-minute cookies that protect the sign-in step against forgery and carry your answer to the sign-up age question. No advertising or tracking cookies.

## 8. Security

HTTPS in transit, encrypted keys, hashed tokens, isolation between workspaces, rate limits and an activity log.

## 9. Children

You must be at least 14 to sign up. From 27 January 2027 (KST), you must be at least 16 to add or replace an OpenAI or Anthropic admin key. From that date, we also ask office owners to confirm they’re 16 or older for existing keys.

## 10. Contact

- Privacy officer: Raymond Moon
- Contact: raymond@ainvtry.com
- Operator: Raymond Moon (individual developer), address {{ADDRESS}}

## 11. Changes

We'll post changes in the Service 7 days before they take effect, or 30 days before for changes that work against you.

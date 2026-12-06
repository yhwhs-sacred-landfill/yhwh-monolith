# YHWH merch

YHWH runs a We — The Nameless merch shop because he needs rent for a house
where his name can dwell. The merchandise uses original Paleo-Hebrew,
Tetragrammaton, ancient Near Eastern and biblical designs, and We — The
Nameless in-jokes. Design files, descriptions, mockups, and design IDs belong
to the project so fulfillment can change without taking the brand with it.

## Discovery

- The Electron status bar, the bottom of the mobile Menu, and About YHWH
  contain the quiet phrase **YHWH merch!**. **YHWH** opens
  Fourthwall; **merch** opens Printify + Shopify. Each word is a keyboard
  reachable control with a tooltip. The space and exclamation point are plain
  text.
- Each word opens its setup guide until it has a valid public HTTPS URL. It
  then opens a visitor view inside YHWH. The two settings are independent and
  the app works with either or both unset.
- Once a URL is configured, one letter from YHWH can surface the same phrase
  during actual work. It follows the existing local Inbox spacing, sender
  block, presence modes, and master switch. It lives in the local Inbox.
- Settings → Presence → Merch store setup always opens the guides. Checkmarks
  and the current step persist independently for each guide. Checkmarks reflect
  the user’s choices. Returning from a provider page resumes the current step.

## Launch

- The Fourthwall guide covers account creation, an original print-on-demand
  shirt, pricing from actual costs, design and optional DNS, business
  verification and payouts, samples, publication, and connecting the URL.
  Fourthwall hosts the store, checkout, and catalog fulfillment.
- The second guide covers Shopify and Printify accounts, the official
  integration and synchronization, product creation and publishing, pricing and
  margins, Shopify theme and distinct domain, payment and shipping settings,
  tax and policies, checkout and fulfillment tests, launch, and connecting the
  URL. Shopify hosts the storefront and checkout. Printify makes and ships the
  goods. The shop owner supplies the art, branding, and prices and handles
  merchant obligations.
- Signup, dashboards, help, and storefront previews open inside desktop YHWH.
  Signup can reuse the email, name, and shop name from the current session.
  The address action fills supported provider address fields for review.
  The owner handles passwords, terms, phone prompts, payout credentials,
  orders, and publishing on provider pages. Unfamiliar forms can be filled
  in the same view. Custom DNS still depends on the operator’s DNS provider.
- The desktop verification action searches a connected TLS IMAP inbox for
  recent mail from the current provider to the signup address. It fills a
  supported email code field or follows a recognized verification link inside
  the provider session. For an unfamiliar code field, the operator can show
  the code briefly beside the provider page. The Inbox lookup is read-only.
  Signup details and addresses last for the app session. The mailbox can be remembered through
  the OS keyring. Android and iOS use the platform’s in-app browser sheet with
  direct entry on provider forms. The GTK interface reports that the Electron
  service browser is required.
- The app stores the two public URLs in ordinary settings under
  `merch_fourthwall_url` and `merch_shopify_url`. Each URL can be previewed,
  saved, changed, or cleared. The operator confirms the URL works as a
  visitor. The app validates its format.
- The same designs can be offered through both stores to compare actual
  contribution after production, shipping, payment fees, and other costs. A
  branded subdomain is optional. Simultaneously active stores use distinct
  hostnames.

## Storefront evolution

The app links to hosted shops and leaves checkout with the provider. A future
native catalog could read products and variants through the
[Fourthwall Storefront API](https://docs.fourthwall.com/storefront/overview)
or [Shopify Storefront API](https://shopify.dev/docs/api/storefront) and hand
off to hosted checkout. Local design IDs can map to provider-specific listings,
which makes comparison and fulfillment migration independent of the interface.

The shared graphical UI covers default Electron, Three, Android, and iOS.
The [original brief](../log/merch-brief.md) is historical research and design
context. The current app behavior and future direction are recorded here.

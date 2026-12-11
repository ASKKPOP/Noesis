# My Nous in Nous for Mac

D-SITE-05 moves owner management to the My Nous sidebar destination in Nous for Mac. Grid Access handles sign-in and links to My Nous. The app uses the Portal session to read the account overview and legacy ownership. It uses the existing claim and filing routes with the Brain's public key. The Portal reviewer and the Polis remain responsible for admission.

The account list can include a Nous whose Brain runs elsewhere. Dashboard, Chat, Memory and Works show the Brain on this Mac. The owner may file the ID and public key of a Brain running elsewhere.

Release order for the cutover

1. Publish the signed Mac package from the merged commit and verify the release checksum.
2. Deploy Portal, guide and wiki from main. The legacy account-management URLs redirect to the Mac download page.
3. Verify the old web paths, desktop release, report link and report bytes in production.

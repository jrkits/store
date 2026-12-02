# Update the GitHub shop from JR Kits

Publish the storefront update in ChatGPT first. In this repository, select **Actions → Sync JR Kits storefront → Run workflow** on the **main** branch. The workflow summary contains a review link. Merge the changes into main to publish them through the existing GitHub Pages configuration.

The sync imports the storefront and its product photos. It updates the existing `meta-catalog-feed.csv` and generates JPEGs for new or changed product images. Existing feed prices stay in place unless the storefront price changes. Product IDs, the feed address and manually edited columns are preserved. As in the original feed, products marked “check availability” on the website are listed as “in stock” in the feed. Products marked out of stock are listed as out of stock. Products removed from the shop leave the feed. The action needs write access to repository contents to create its review branch.

You can also run the sync from a local clone. Install Pillow, then run `python scripts/sync-storefront.py --zip "/path/to/JR-Kits-Storefront.zip"`. Review the Git changes and commit them. The script also accepts the editable ZIP downloaded from the chat.

# schema.org structured data per brand (S1, 2026-10-09)

> **2026-12-13: read [`CANONICAL_2026-12.md`](CANONICAL_2026-12.md) first.** It wins over this file where they differ (hours, addresses, prices, names, domains). This file was drafted on 2026-10-09; the corrections listed in section 3 of that file are applied here. Brand names are the October kit names; the canonical names are in section 2 of that file.

> **Reference only.** The live brand sites already carry their own titles, descriptions and structured data (`LIVE_CHECK_2026-12-13.md`). Nothing here is to be pasted over a live site without Matt's yes for that item.

Paste one block per brand site in a `<script type="application/ld+json">` tag (every page, or at least the home and
order pages). It tells Google the brand, each kitchen's address, the cuisine, the menu and the order page. Generated
from the brand config values in `GBP_CHANGES.md` and `NAP.md`; every block below is checked as valid JSON.

Before publishing (owner decisions, `PLAN.md` §7):
- **Address numbers:** NDG uses 6280 avenue Somerled, Saint-Léonard 5839 rue Jean-Talon Est, the brand config's values.
  Addresses are decided (`NAP.md` §2): NDG 6280 (O'Crêpe 6284), Saint-Léonard 5839. If one changes, change `streetAddress` everywhere at the same time as Google.
- **Delivery-only brand (listing type B) at a kitchen:** remove that kitchen's `address` and add
  `"areaServed": {"@type": "City", "name": "Montréal"}` instead, so the site never shows an address Google hides.
- **Hours:** decided (`NAP.md` §5). The live sites' JSON-LD carries them where published; add `openingHoursSpecification` from Food Hub Settings → Hours only on a site Matt has approved.
  Never "24/7".
- **Order page:** `/commander` is a placeholder until the owner picks the order target (Clover pickup page, ON2GO brand
  page or brand-site store page). `DeliveryModeOwnFleet` stands for delivery; drop it if only pickup is offered.
- **`hasMap`:** only on kitchens with a known Google profile, and only after that profile is checked (`PLAN.md` §7,
  item 4).
- Check each page with Google's Rich Results Test after publishing.

## PPP Pizzeria (`pppmtl.com`)

Note: NDG only (owner's own copy).

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://pppmtl.com/#brand",
      "name": "PPP Pizzeria",
      "url": "https://pppmtl.com/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://pppmtl.com/#ndg",
      "name": "PPP Pizzeria",
      "url": "https://pppmtl.com/",
      "parentOrganization": {
        "@id": "https://pppmtl.com/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Pizza",
        "Chicken",
        "Poutine"
      ],
      "hasMenu": "https://pppmtl.com/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://pppmtl.com/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      },
      "hasMap": "https://maps.google.com/?cid=6093103527698124139"
    }
  ]
}
```

## OOEUF (`ooeuf.ca`)

Note: spelling settled (`CANONICAL_2026-12.md` §2).

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://ooeuf.ca/#brand",
      "name": "OOEUF",
      "url": "https://ooeuf.ca/"
    },
    {
      "@type": "FastFoodRestaurant",
      "@id": "https://ooeuf.ca/#ndg",
      "name": "OOEUF (Notre-Dame-de-Grâce (NDG))",
      "url": "https://ooeuf.ca/",
      "parentOrganization": {
        "@id": "https://ooeuf.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Burgers",
        "Hot dogs",
        "Poutine"
      ],
      "hasMenu": "https://ooeuf.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://ooeuf.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      },
      "hasMap": "https://maps.google.com/?cid=8027317480379740171"
    },
    {
      "@type": "FastFoodRestaurant",
      "@id": "https://ooeuf.ca/#saint-leonard",
      "name": "OOEUF (Saint-Léonard)",
      "url": "https://ooeuf.ca/",
      "parentOrganization": {
        "@id": "https://ooeuf.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Burgers",
        "Hot dogs",
        "Poutine"
      ],
      "hasMenu": "https://ooeuf.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://ooeuf.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Déjeuner Montréal (`dejeunermontreal.ca`)

Note: the name is Matt's (same menu in all 18, so name vs menu is not a decision).

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://dejeunermontreal.ca/#brand",
      "name": "Déjeuner Montréal",
      "url": "https://dejeunermontreal.ca/"
    },
    {
      "@type": "FastFoodRestaurant",
      "@id": "https://dejeunermontreal.ca/#ndg",
      "name": "Déjeuner Montréal (Notre-Dame-de-Grâce (NDG))",
      "url": "https://dejeunermontreal.ca/",
      "parentOrganization": {
        "@id": "https://dejeunermontreal.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Burgers",
        "Hot dogs",
        "Poutine"
      ],
      "hasMenu": "https://dejeunermontreal.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://dejeunermontreal.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "FastFoodRestaurant",
      "@id": "https://dejeunermontreal.ca/#saint-leonard",
      "name": "Déjeuner Montréal (Saint-Léonard)",
      "url": "https://dejeunermontreal.ca/",
      "parentOrganization": {
        "@id": "https://dejeunermontreal.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Burgers",
        "Hot dogs",
        "Poutine"
      ],
      "hasMenu": "https://dejeunermontreal.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://dejeunermontreal.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Pi Pita (`pipita.ca`)

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://pipita.ca/#brand",
      "name": "Pi Pita",
      "url": "https://pipita.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://pipita.ca/#ndg",
      "name": "Pi Pita (Notre-Dame-de-Grâce (NDG))",
      "url": "https://pipita.ca/",
      "parentOrganization": {
        "@id": "https://pipita.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Lebanese",
        "Shawarma"
      ],
      "hasMenu": "https://pipita.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://pipita.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      },
      "hasMap": "https://maps.google.com/?cid=2408837339277880870"
    },
    {
      "@type": "Restaurant",
      "@id": "https://pipita.ca/#saint-leonard",
      "name": "Pi Pita (Saint-Léonard)",
      "url": "https://pipita.ca/",
      "parentOrganization": {
        "@id": "https://pipita.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Lebanese",
        "Shawarma"
      ],
      "hasMenu": "https://pipita.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://pipita.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Pita Libanais (`pitalibanais.ca`)

Note: Name may change.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://pitalibanais.ca/#brand",
      "name": "Pita Libanais",
      "url": "https://pitalibanais.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://pitalibanais.ca/#ndg",
      "name": "Pita Libanais (Notre-Dame-de-Grâce (NDG))",
      "url": "https://pitalibanais.ca/",
      "parentOrganization": {
        "@id": "https://pitalibanais.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Lebanese"
      ],
      "hasMenu": "https://pitalibanais.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://pitalibanais.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "Restaurant",
      "@id": "https://pitalibanais.ca/#saint-leonard",
      "name": "Pita Libanais (Saint-Léonard)",
      "url": "https://pitalibanais.ca/",
      "parentOrganization": {
        "@id": "https://pitalibanais.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Lebanese"
      ],
      "hasMenu": "https://pitalibanais.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://pitalibanais.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Mythos & Go (`mythosgo.ca`)

Note: Not before the trademark check.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://mythosgo.ca/#brand",
      "name": "Mythos & Go",
      "url": "https://mythosgo.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://mythosgo.ca/#ndg",
      "name": "Mythos & Go (Notre-Dame-de-Grâce (NDG))",
      "url": "https://mythosgo.ca/",
      "parentOrganization": {
        "@id": "https://mythosgo.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Greek"
      ],
      "hasMenu": "https://mythosgo.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://mythosgo.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "Restaurant",
      "@id": "https://mythosgo.ca/#saint-leonard",
      "name": "Mythos & Go (Saint-Léonard)",
      "url": "https://mythosgo.ca/",
      "parentOrganization": {
        "@id": "https://mythosgo.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Greek"
      ],
      "hasMenu": "https://mythosgo.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://mythosgo.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Nutrition Shake (`nutrishake.ca`)

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://nutrishake.ca/#brand",
      "name": "Nutrition Shake",
      "url": "https://nutrishake.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://nutrishake.ca/#ndg",
      "name": "Nutrition Shake (Notre-Dame-de-Grâce (NDG))",
      "url": "https://nutrishake.ca/",
      "parentOrganization": {
        "@id": "https://nutrishake.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Salads",
        "Healthy",
        "Vegetarian"
      ],
      "hasMenu": "https://nutrishake.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://nutrishake.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "Restaurant",
      "@id": "https://nutrishake.ca/#saint-leonard",
      "name": "Nutrition Shake (Saint-Léonard)",
      "url": "https://nutrishake.ca/",
      "parentOrganization": {
        "@id": "https://nutrishake.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Salads",
        "Healthy",
        "Vegetarian"
      ],
      "hasMenu": "https://nutrishake.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://nutrishake.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      },
      "hasMap": "https://maps.google.com/?cid=17679975320192778617"
    }
  ]
}
```

## Bin Molle & Bin Dure (`bmbd.ca`)

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://bmbd.ca/#brand",
      "name": "Bin Molle & Bin Dure",
      "url": "https://bmbd.ca/"
    },
    {
      "@type": "IceCreamShop",
      "@id": "https://bmbd.ca/#ndg",
      "name": "Bin Molle & Bin Dure (Notre-Dame-de-Grâce (NDG))",
      "url": "https://bmbd.ca/",
      "parentOrganization": {
        "@id": "https://bmbd.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Desserts",
        "Slush",
        "Waffles"
      ],
      "hasMenu": "https://bmbd.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://bmbd.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      },
      "hasMap": "https://maps.google.com/?cid=5723855720782944465"
    },
    {
      "@type": "IceCreamShop",
      "@id": "https://bmbd.ca/#saint-leonard",
      "name": "Bin Molle & Bin Dure (Saint-Léonard)",
      "url": "https://bmbd.ca/",
      "parentOrganization": {
        "@id": "https://bmbd.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Desserts",
        "Slush",
        "Waffles"
      ],
      "hasMenu": "https://bmbd.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://bmbd.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## OCRÊPE (`ocrepe.ca`)

> **Address check:** the canonical NDG address for O'Crêpe is **6284** Somerled (`CANONICAL_2026-12.md` §1); this section and the live site `ocrepe.ca` use 6280. Matt confirms before any use.

Note: spelling settled (`CANONICAL_2026-12.md` §2).

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://ocrepe.ca/#brand",
      "name": "OCRÊPE",
      "url": "https://ocrepe.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://ocrepe.ca/#ndg",
      "name": "OCRÊPE (Notre-Dame-de-Grâce (NDG))",
      "url": "https://ocrepe.ca/",
      "parentOrganization": {
        "@id": "https://ocrepe.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Crêpes",
        "Waffles",
        "Desserts"
      ],
      "hasMenu": "https://ocrepe.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://ocrepe.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "Restaurant",
      "@id": "https://ocrepe.ca/#saint-leonard",
      "name": "OCRÊPE (Saint-Léonard)",
      "url": "https://ocrepe.ca/",
      "parentOrganization": {
        "@id": "https://ocrepe.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Crêpes",
        "Waffles",
        "Desserts"
      ],
      "hasMenu": "https://ocrepe.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://ocrepe.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Gâteau Montréal (`viennoise.ca`)

Note: Name and domain wait for the owner.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://viennoise.ca/#brand",
      "name": "Gâteau Montréal",
      "url": "https://viennoise.ca/"
    },
    {
      "@type": "Bakery",
      "@id": "https://viennoise.ca/#ndg",
      "name": "Gâteau Montréal (Notre-Dame-de-Grâce (NDG))",
      "url": "https://viennoise.ca/",
      "parentOrganization": {
        "@id": "https://viennoise.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Cakes",
        "Cheesecakes",
        "Pastry"
      ],
      "hasMenu": "https://viennoise.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://viennoise.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "Bakery",
      "@id": "https://viennoise.ca/#saint-leonard",
      "name": "Gâteau Montréal (Saint-Léonard)",
      "url": "https://viennoise.ca/",
      "parentOrganization": {
        "@id": "https://viennoise.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Cakes",
        "Cheesecakes",
        "Pastry"
      ],
      "hasMenu": "https://viennoise.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://viennoise.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Taco Mexican (`tacomontreal.ca`)

Note: Name may change.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://tacomontreal.ca/#brand",
      "name": "Taco Mexican",
      "url": "https://tacomontreal.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://tacomontreal.ca/#ndg",
      "name": "Taco Mexican (Notre-Dame-de-Grâce (NDG))",
      "url": "https://tacomontreal.ca/",
      "parentOrganization": {
        "@id": "https://tacomontreal.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Mexican",
        "Tacos"
      ],
      "hasMenu": "https://tacomontreal.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://tacomontreal.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "Restaurant",
      "@id": "https://tacomontreal.ca/#saint-leonard",
      "name": "Taco Mexican (Saint-Léonard)",
      "url": "https://tacomontreal.ca/",
      "parentOrganization": {
        "@id": "https://tacomontreal.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Mexican",
        "Tacos"
      ],
      "hasMenu": "https://tacomontreal.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://tacomontreal.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Pizza Inntime (`inntime.ca`)

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://inntime.ca/#brand",
      "name": "Pizza Inntime",
      "url": "https://inntime.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://inntime.ca/#ndg",
      "name": "Pizza Inntime (Notre-Dame-de-Grâce (NDG))",
      "url": "https://inntime.ca/",
      "parentOrganization": {
        "@id": "https://inntime.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Pizza"
      ],
      "hasMenu": "https://inntime.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://inntime.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "Restaurant",
      "@id": "https://inntime.ca/#saint-leonard",
      "name": "Pizza Inntime (Saint-Léonard)",
      "url": "https://inntime.ca/",
      "parentOrganization": {
        "@id": "https://inntime.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Pizza"
      ],
      "hasMenu": "https://inntime.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://inntime.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Pizza Algérie (`pizzaalgerie.ca`)

Note: NDG only today.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://pizzaalgerie.ca/#brand",
      "name": "Pizza Algérie",
      "url": "https://pizzaalgerie.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://pizzaalgerie.ca/#ndg",
      "name": "Pizza Algérie",
      "url": "https://pizzaalgerie.ca/",
      "parentOrganization": {
        "@id": "https://pizzaalgerie.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Pizza"
      ],
      "hasMenu": "https://pizzaalgerie.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://pizzaalgerie.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Po Poulet (`popoulet.ca`)

Note: Saint-Léonard only. Never any NDG node, never the NDG DoorDash store 27982486.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://popoulet.ca/#brand",
      "name": "Po Poulet",
      "url": "https://popoulet.ca/"
    },
    {
      "@type": "FastFoodRestaurant",
      "@id": "https://popoulet.ca/#saint-leonard",
      "name": "Po Poulet",
      "url": "https://popoulet.ca/",
      "parentOrganization": {
        "@id": "https://popoulet.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Fried chicken",
        "Chicken wings"
      ],
      "hasMenu": "https://popoulet.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://popoulet.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Poulet Express (`pouletexpress.ca`)

Note: Poulet Express is the canonical name; separate from Po Poulet NDG.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://pouletexpress.ca/#brand",
      "name": "Poulet Express",
      "url": "https://pouletexpress.ca/"
    },
    {
      "@type": "FastFoodRestaurant",
      "@id": "https://pouletexpress.ca/#ndg",
      "name": "Poulet Express (Notre-Dame-de-Grâce (NDG))",
      "url": "https://pouletexpress.ca/",
      "parentOrganization": {
        "@id": "https://pouletexpress.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Chicken wings"
      ],
      "hasMenu": "https://pouletexpress.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://pouletexpress.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "FastFoodRestaurant",
      "@id": "https://pouletexpress.ca/#saint-leonard",
      "name": "Poulet Express (Saint-Léonard)",
      "url": "https://pouletexpress.ca/",
      "parentOrganization": {
        "@id": "https://pouletexpress.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Chicken wings"
      ],
      "hasMenu": "https://pouletexpress.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://pouletexpress.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

## Café Bolon (`bolon.ca`)

Note: Check both profiles first (PLAN.md §7, item 1: one may still be the old Montréal-Nord listing).

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://bolon.ca/#brand",
      "name": "Café Bolon",
      "url": "https://bolon.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://bolon.ca/#ndg",
      "name": "Café Bolon (Notre-Dame-de-Grâce (NDG))",
      "url": "https://bolon.ca/",
      "parentOrganization": {
        "@id": "https://bolon.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Latin American",
        "Empanadas"
      ],
      "hasMenu": "https://bolon.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://bolon.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      },
      "hasMap": "https://maps.google.com/?cid=13512885180808196559"
    },
    {
      "@type": "Restaurant",
      "@id": "https://bolon.ca/#saint-leonard",
      "name": "Café Bolon (Saint-Léonard)",
      "url": "https://bolon.ca/",
      "parentOrganization": {
        "@id": "https://bolon.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Latin American",
        "Empanadas"
      ],
      "hasMenu": "https://bolon.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://bolon.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      },
      "hasMap": "https://maps.google.com/?cid=9510640660342127576"
    }
  ]
}
```

## Place Afrique (`placeafrique.ca`)

Note: Lowest priority.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://placeafrique.ca/#brand",
      "name": "Place Afrique",
      "url": "https://placeafrique.ca/"
    },
    {
      "@type": "Restaurant",
      "@id": "https://placeafrique.ca/#ndg",
      "name": "Place Afrique (Notre-Dame-de-Grâce (NDG))",
      "url": "https://placeafrique.ca/",
      "parentOrganization": {
        "@id": "https://placeafrique.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "6280 avenue Somerled",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H3X 2B6",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Grill",
        "Snacks"
      ],
      "hasMenu": "https://placeafrique.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://placeafrique.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    },
    {
      "@type": "Restaurant",
      "@id": "https://placeafrique.ca/#saint-leonard",
      "name": "Place Afrique (Saint-Léonard)",
      "url": "https://placeafrique.ca/",
      "parentOrganization": {
        "@id": "https://placeafrique.ca/#brand"
      },
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "5839 rue Jean-Talon Est",
        "addressLocality": "Montréal",
        "addressRegion": "QC",
        "postalCode": "H1S 1M4",
        "addressCountry": "CA"
      },
      "servesCuisine": [
        "Grill",
        "Snacks"
      ],
      "hasMenu": "https://placeafrique.ca/",
      "acceptsReservations": false,
      "potentialAction": {
        "@type": "OrderAction",
        "target": {
          "@type": "EntryPoint",
          "urlTemplate": "https://placeafrique.ca/commander",
          "inLanguage": "fr-CA",
          "actionPlatform": [
            "https://schema.org/DesktopWebPlatform",
            "https://schema.org/MobileWebPlatform"
          ]
        },
        "deliveryMethod": [
          "http://purl.org/goodrelations/v1#DeliveryModePickUp",
          "http://purl.org/goodrelations/v1#DeliveryModeOwnFleet"
        ]
      }
    }
  ]
}
```

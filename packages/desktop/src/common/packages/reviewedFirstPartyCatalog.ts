/** Immutable first-party artifacts from the reviewed 2026-10-30 release.
 * This is a Core-bundled offline fallback, not a live remote catalog.
 * Preserve original manifest signatures and publication review records.
 * A newer signed remote catalog continues to govern updates and revocations.
 */
import type { PackageCatalogEntry } from './types';
export const REVIEWED_FIRST_PARTY_APPS: readonly PackageCatalogEntry[] = [
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.browser",
      "publisherId": "com.tomni",
      "name": "Browser",
      "description": "An independently downloadable Browser surface backed by the trusted native browser bridge.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "browser",
          "title": "Browser",
          "surface": "apps/browser",
          "pinnable": true,
          "runtime": "trusted-react",
          "entrypoint": "app.js",
          "styleEntrypoint": "style.css"
        }
      ],
      "permissions": [
        "browser.control",
        "network.access",
        "model.invoke"
      ],
      "dependencies": [],
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "browser",
            "title": "Browser",
            "moduleId": "browser"
          }
        ]
      },
      "tags": [
        "browser",
        "web-agent",
        "research"
      ],
      "artifact": {
        "integrity": "sha256-1c950088bccd0f24d7d36ddaddf44b2445d3d7761874904c3abe8b32eb55109c",
        "sizeBytes": 6260743,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "45oYASQ0boOhl8a9KfmL2PuehYxDvOsYkK3qoCY7Tfwqx/QASctTtYrl6bb09o5/2nTxwshmNMpQHlBr+LsSBg=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.browser-1.0.1.tomny",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-1b35bff041f946a659576e039adde1596de7eec87ea2f94b9768a8b69648d6fd",
      "artifactIntegrity": "sha256-1c950088bccd0f24d7d36ddaddf44b2445d3d7761874904c3abe8b32eb55109c",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.ide",
      "publisherId": "com.tomni",
      "name": "IDE",
      "description": "An independently downloadable IDE surface backed by the reviewed workspace bridge.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "ide",
          "title": "IDE",
          "surface": "apps/ide",
          "pinnable": true,
          "runtime": "trusted-react",
          "entrypoint": "app.js",
          "styleEntrypoint": "style.css"
        }
      ],
      "permissions": [
        "workspace.read",
        "workspace.write",
        "model.invoke"
      ],
      "dependencies": [],
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "ide",
            "title": "IDE",
            "moduleId": "ide"
          }
        ]
      },
      "tags": [
        "ide",
        "editor",
        "workspace"
      ],
      "artifact": {
        "integrity": "sha256-639715bf60d063f4d1ddddd16ecb443dc63b7e4364a9484012ce30a3036a4374",
        "sizeBytes": 27075351,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "nlaLQ2mvuPP13r7fi+5XZPYWO1lHx3sugOfVUMHM2TtcPxIrbArGawXlkUZRtTpWxEW+m6pumsnJSz0Y7AKkDA=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.ide-1.0.1.tomny",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-6944c51cf355227463634480b3e6fa3a67bfd619b239aca97844d0e3e2dbb6aa",
      "artifactIntegrity": "sha256-639715bf60d063f4d1ddddd16ecb443dc63b7e4364a9484012ce30a3036a4374",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.automation-studio",
      "publisherId": "com.tomni",
      "name": "Automation Studio",
      "description": "An independently downloaded workflow builder for scheduled, agentic and connected automations.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "automation",
          "title": "Automation Studio",
          "surface": "apps/automation-studio",
          "pinnable": true,
          "runtime": "trusted-react",
          "entrypoint": "app.js",
          "styleEntrypoint": "style.css"
        }
      ],
      "permissions": [
        "agent.invoke",
        "automation.execute",
        "browser.control",
        "credentials.manage",
        "model.invoke",
        "network.access",
        "notifications.show",
        "scheduler.manage",
        "workspace.read",
        "workspace.write"
      ],
      "dependencies": [],
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "automation",
            "title": "Automation Studio",
            "moduleId": "automation"
          }
        ]
      },
      "tags": [
        "automation",
        "workflows",
        "agents",
        "scheduling"
      ],
      "artifact": {
        "integrity": "sha256-8e73045b5c24aae93084ba7e4b4ea732e57437bde6a7e810b7b21992c499037a",
        "sizeBytes": 6746386,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "irD5oOC0IMOhEJYUThtiaqQbxDsRycEyBeI6aOXrvDzawt33K5vlgPs19lbF2D+a3P4OBkSQzn+IHoFJWczhCQ=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.automation-studio-1.0.1.tomny",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-26f1801ed0ca742526eee04ee37c177fccf60ab19bda483b45f191593217db5f",
      "artifactIntegrity": "sha256-8e73045b5c24aae93084ba7e4b4ea732e57437bde6a7e810b7b21992c499037a",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.company",
      "publisherId": "com.tomni",
      "name": "Company",
      "description": "A signed multi-agent company workspace installed as a package.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "company",
          "title": "Company",
          "surface": "apps/company",
          "pinnable": true,
          "runtime": "trusted-react",
          "entrypoint": "app.js"
        }
      ],
      "permissions": [
        "agent.invoke",
        "model.invoke"
      ],
      "dependencies": [],
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "company",
            "title": "Company",
            "moduleId": "company"
          }
        ]
      },
      "tags": [
        "company",
        "agents",
        "orchestration"
      ],
      "artifact": {
        "integrity": "sha256-eb895b9ca354fe08a7f676261e870806f937533364aa3a1a120a15ee7eeab011",
        "sizeBytes": 987520,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "DS5dbzqNPaRQG0ifcmN+qXjOWmxsqBMob947ijDBwXgt9N6X/NeYQDyjrWvdziqu89ixbk2ngq4+zuQeNDLMDg=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.company-1.0.1.tomny",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-e6ac38dc28f81914374429d6f8cad9c38e37bc221ab39db7bcf13e93d7d151d0",
      "artifactIntegrity": "sha256-eb895b9ca354fe08a7f676261e870806f937533364aa3a1a120a15ee7eeab011",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.knowledge",
      "publisherId": "com.tomni",
      "name": "Knowledge",
      "description": "A signed realtime knowledge inspector installed as a package.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "knowledge",
          "title": "Knowledge",
          "surface": "apps/knowledge",
          "pinnable": true,
          "runtime": "trusted-react",
          "entrypoint": "app.js"
        }
      ],
      "permissions": [
        "knowledge.read"
      ],
      "dependencies": [],
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "knowledge",
            "title": "Knowledge",
            "moduleId": "knowledge"
          }
        ]
      },
      "tags": [
        "knowledge",
        "facts",
        "research"
      ],
      "artifact": {
        "integrity": "sha256-e3fb9c867229eaadfef6efe64d83a8e6ad2b27ef3ebb83f485df0ea07071b868",
        "sizeBytes": 504690,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "dqVGjRrDa+hGM+ObBEnpXRQrTXz/6+SD9UScBsR/52YLUcchQmDWteqJmVsqfk6nwKTOS7UjiOTAVGUPum6LAg=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.knowledge-1.0.1.tomny",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-1f68f86a7e475a90c57df96ff610a2dcc7f1dc3df17961c614cf70ece3b00a7d",
      "artifactIntegrity": "sha256-e3fb9c867229eaadfef6efe64d83a8e6ad2b27ef3ebb83f485df0ea07071b868",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.pet",
      "publisherId": "com.tomni",
      "name": "Pet",
      "description": "A signed desktop companion controls package.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "pet",
          "title": "Pet",
          "surface": "apps/pet",
          "pinnable": true,
          "runtime": "trusted-react",
          "entrypoint": "app.js"
        }
      ],
      "permissions": [
        "desktop.pet.control"
      ],
      "dependencies": [],
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "pet",
            "title": "Pet",
            "moduleId": "pet"
          }
        ]
      },
      "tags": [
        "pet",
        "desktop",
        "companion"
      ],
      "artifact": {
        "integrity": "sha256-e4dfac2598c2fb6583ecdaa6415ed0d00895eef8114a3c231b6d9a5f4fd1ab88",
        "sizeBytes": 434417,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "BsZcMMZ8x2DD5FlxarLqkBV9EEgeyreSmIuvQGm2fZSV1bknR5MfQ9hgUME8C++NgwP4KG3YGTlX+bMWj74oCA=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.pet-1.0.1.tomny",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-9702bdd6294d9e9dbeb3aa1f0fa2124bde9024e7e1a7e8f0102c96f9e662a6ac",
      "artifactIntegrity": "sha256-e4dfac2598c2fb6583ecdaa6415ed0d00895eef8114a3c231b6d9a5f4fd1ab88",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.document-studio",
      "publisherId": "com.tomni",
      "name": "Document Studio",
      "description": "An independently downloaded workspace for files, Office documents and live collaboration.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "document",
          "title": "Document Studio",
          "surface": "apps/document-studio",
          "pinnable": true,
          "runtime": "trusted-react",
          "entrypoint": "app.js",
          "styleEntrypoint": "style.css"
        }
      ],
      "permissions": [
        "workspace.read",
        "workspace.write"
      ],
      "dependencies": [],
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "document",
            "title": "Document Studio",
            "moduleId": "document"
          }
        ]
      },
      "tags": [
        "documents",
        "office",
        "files",
        "collaboration"
      ],
      "artifact": {
        "integrity": "sha256-90d3c603d936f71fb078d0c5bf09198ef48da1040aa7a198e8d6c82e398d91a2",
        "sizeBytes": 6763043,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "pNRyiP1W+5k/QCpJCkN5rO+YyMXMj6nIHtDpoe94aRFOZm5QsV+ZVUo2hmHwKvpWc+9uSfDILs3RaYyoBw1EDw=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.document-studio-1.0.1.tomny",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-b28b79109550b2a37a20537b5c37e79bd17bb677b89c17fddc0aa2cf7a592576",
      "artifactIntegrity": "sha256-90d3c603d936f71fb078d0c5bf09198ef48da1040aa7a198e8d6c82e398d91a2",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.design-studio",
      "publisherId": "com.tomni",
      "name": "Design Studio",
      "description": "An independently downloaded visual authoring and interactive presentation workspace powered by VIU.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "design",
          "title": "Design Studio",
          "surface": "apps/design-studio",
          "pinnable": true,
          "runtime": "trusted-react",
          "entrypoint": "app.js",
          "styleEntrypoint": "style.css"
        }
      ],
      "permissions": [
        "workspace.read",
        "workspace.write"
      ],
      "dependencies": [],
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "design",
            "title": "Design Studio",
            "moduleId": "design"
          }
        ]
      },
      "mainContributions": [
        {
          "schemaVersion": 1,
          "id": "design-viu-v1"
        }
      ],
      "tags": [
        "design",
        "visual-authoring",
        "prototype",
        "viu"
      ],
      "artifact": {
        "integrity": "sha256-5e2b5c56869b5add2320f445266f75840f05cbea9e9d783882bf85409db70d93",
        "sizeBytes": 7411323,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "9oTIdv4uGjzMJMjRPKihvMbK/qwF7KymGy6b9Ygi2KGACq+LTU6qFB1HtO904p1ZWr+1DM4sOmD3qDHTy91LBA=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.design-studio-1.0.1.tomny",
    "mainContributions": [
      {
        "schemaVersion": 1,
        "id": "design-viu-v1"
      }
    ],
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-31223c27bbf8c5f1bb2dd57b53293aa10853a175369667d5a28d5fc995084cf7",
      "artifactIntegrity": "sha256-5e2b5c56869b5add2320f445266f75840f05cbea9e9d783882bf85409db70d93",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.runtime-pilot",
      "publisherId": "com.tomni",
      "name": "Runtime Capability Pilot",
      "description": "A minimal signed sandbox package that verifies the supervised host capability ABI.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.1",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "runtime-pilot",
          "title": "Runtime Capability Pilot",
          "surface": "apps/runtime-pilot",
          "pinnable": false,
          "runtime": "sandboxed-web",
          "entrypoint": "index.html"
        }
      ],
      "permissions": [
        "host.ipc"
      ],
      "dependencies": [],
      "aiAccess": {
        "schemaVersion": 1,
        "operations": [
          {
            "id": "apply-instruction",
            "capability": "surface.ai.runtime-pilot.apply-instruction",
            "inputSchemaVersion": 1,
            "dataClasses": [
              "conversation"
            ],
            "destinationIds": []
          }
        ]
      },
      "contributions": {
        "version": 1,
        "apps": [
          {
            "id": "runtime-pilot",
            "title": "Runtime Capability Pilot",
            "moduleId": "runtime-pilot"
          }
        ]
      },
      "tags": [
        "runtime",
        "security",
        "capability",
        "pilot"
      ],
      "artifact": {
        "integrity": "sha256-5ffa7259893c90b43a28d65fbc309b6eaeda10e521a77ddbf0360542ccb20d3c",
        "sizeBytes": 4936,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-10",
          "value": "a1mwV5BqkyXb0wdp0iWyQ5zQ5/AQnU5ZQNN237cwyBlGqtl4YBDe5kxyzNRMARavoASrpFEyAOek1m/rbLXtBQ=="
        }
      }
    },
    "trust": "signed-first-party",
    "delivery": "downloaded-package",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.runtime-pilot-1.0.1.tomny",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "human-approved",
      "fingerprint": "sha256-02d98b93e872117b73b5690b2df543fa32f289cd180bff18441f68ae32418f6a",
      "artifactIntegrity": "sha256-5ffa7259893c90b43a28d65fbc309b6eaeda10e521a77ddbf0360542ccb20d3c",
      "reviewedAt": "2026-10-30T08:41:07Z",
      "reviewerId": "VNDT1625"
    }
  },
  {
    "delivery": "downloaded-package",
    "trust": "signed-first-party",
    "artifactUrl": "https://github.com/VNDT1625/Tomny-Store/releases/download/tomni-store-v1/com.tomni.calculator-1.0.0.tomni-package.json",
    "publicationReview": {
      "schemaVersion": 2,
      "disposition": "auto-approved",
      "fingerprint": "sha256-da54bd7062be8eed54c0de7b09142b8cbb036f6f60e7487934a58d6f95a9c279",
      "artifactIntegrity": "sha256-4d54478e4b0795c63bf7688bcdb8f6e5ee4184991c2126981cc9979cc3880edf",
      "reviewedAt": "2026-09-06T00:00:00.000Z"
    },
    "manifest": {
      "schemaVersion": 1,
      "id": "com.tomni.calculator",
      "publisherId": "com.tomni",
      "name": "Calculator",
      "description": "A secure calculator whose interface and logic are downloaded as a signed Tomny package.",
      "type": "app",
      "bundleKind": "single",
      "version": "1.0.0",
      "engines": {
        "tomni": ">=0.0.0"
      },
      "modules": [
        {
          "id": "calculator",
          "title": "Calculator",
          "surface": "apps/calculator",
          "pinnable": true,
          "runtime": "sandboxed-web",
          "entrypoint": "index.html"
        }
      ],
      "permissions": [],
      "dependencies": [],
      "tags": [
        "calculator",
        "productivity",
        "offline"
      ],
      "artifact": {
        "integrity": "sha256-4d54478e4b0795c63bf7688bcdb8f6e5ee4184991c2126981cc9979cc3880edf",
        "sizeBytes": 3656,
        "signature": {
          "algorithm": "ed25519",
          "keyId": "tomni-store-2026-01",
          "value": "Mp8GH7Y9+WVO1p0zggLaXjKcckwoYb7hYqIGKQwQmmf8rZVlygbzzHR0KCEX1rRsEqneHG9CELs4J++z5gHXBA=="
        }
      }
    }
  }
];

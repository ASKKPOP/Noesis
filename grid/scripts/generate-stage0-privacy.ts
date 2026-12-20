import { CATALOG } from '../src/api/brain-catalog/index.js';
import { privacyProjectionFixture } from '../src/api/brain-catalog/privacy-projections.js';

process.stdout.write(JSON.stringify(privacyProjectionFixture(CATALOG), null, 2) + '\n');

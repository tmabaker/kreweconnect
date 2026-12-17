'use strict';
// Azure Functions v4 programming model: requiring each module registers its HTTP triggers.
require('./functions/core');
require('./functions/people');
require('./functions/requests');
require('./functions/admin');
require('./functions/apply');
require('./functions/service');
// Optional modules; each answers 404 unless the client profile turns it on.
require('./functions/performance');
require('./functions/training');
require('./functions/careers');
require('./functions/self');

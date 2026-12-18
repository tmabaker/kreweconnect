'use strict';
// Azure Functions v4 programming model: requiring each module registers its HTTP triggers.
// The registry records them first, so the KreweConnect self-service relay can reach the employee routes.
require('./lib/registry').install(require('@azure/functions').app);
require('./functions/core');
require('./functions/people');
require('./functions/requests');
require('./functions/admin');
require('./functions/apply');
require('./functions/service');
// Optional modules; each answers 404 unless the client profile turns it on.
require('./functions/performance');
require('./functions/evaluations');
require('./functions/training');
require('./functions/careers');
require('./functions/self');
// Employee self-service through KreweConnect (service key). Registered last: it looks up the routes above.
require('./functions/self-service');

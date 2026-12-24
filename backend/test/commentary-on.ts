/**
 * Set up before every integration and Redis test file: AI commentary is on in them, whatever
 * backend/.env says. A developer may turn it off there, for example so that a local server
 * leaves a shared Groq quota to production. These tests put a fake in place of the provider
 * and check that lines are written. A variable of the environment takes precedence over the
 * file, and the file is read when AppModule is imported, so it is set before any test file.
 */
process.env['AI_COMMENTARY'] = 'on';

import { emailSchema, userRoleSchema } from '@krikbuzz/shared';
import dataSource from '../database/data-source.js';
import { setUserRole } from '../users/set-user-role.js';

/**
 * Usage: npm run user:set-role -- <email> <fan|admin>
 *
 * The only way to create an administrator. It promotes an account that signed
 * up normally, so no admin password is ever shipped, seeded or typed here.
 */
const [emailArgument, roleArgument] = process.argv.slice(2);
const email = emailSchema.safeParse(emailArgument);
const role = userRoleSchema.safeParse(roleArgument);

if (!email.success || !role.success) {
  console.error('Usage: npm run user:set-role -- <email> <fan|admin>');
  process.exitCode = 1;
} else {
  await dataSource.initialize();
  try {
    if (await setUserRole(dataSource, email.data, role.data)) {
      console.log(`${email.data} now has the role "${role.data}".`);
    } else {
      console.error(`No account uses ${email.data}. Sign up first, then run this again.`);
      process.exitCode = 1;
    }
  } finally {
    await dataSource.destroy();
  }
}

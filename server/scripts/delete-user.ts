import { prisma, disconnectDb } from '../src/db';
import { deleteAccountWithTombstone } from '../src/account/account-tombstones';
import { Logger } from '../src/logger';
import { assertDestructiveDbAllowed } from './lib/env-safety';

const deleteUser = async (email: string) => {
  try {
    // Check if user exists first
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      Logger.warn(`User with email "${email}" not found.`);
      return;
    }

    // Same entry point as DELETE /account: cascading deletes handle the related rows
    // (operations, syncState, devices …) and the tombstone is written in that
    // transaction, so an operator deleting an account cannot produce a backup-restorable
    // account with no closure record.
    await prisma.$transaction((tx) => deleteAccountWithTombstone(tx, user.id));

    Logger.info(`Successfully deleted user: ${email}`);
  } catch (error) {
    Logger.error('Error deleting user:', error);
    process.exit(1);
  } finally {
    await disconnectDb();
  }
};

// Get email from command line arguments. `--confirm-db` / `--yes-production`
// are guard flags and never become the email, so the original
// `npm run delete-user -- <email>` form keeps working.
const rawArgs = process.argv.slice(2);
const guardArgs: string[] = [];
const positional: string[] = [];
for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (arg === '--yes-production') {
    guardArgs.push(arg);
  } else if (arg === '--confirm-db') {
    guardArgs.push(arg, rawArgs[i + 1] ?? '');
    i += 1;
  } else if (arg.startsWith('--confirm-db=')) {
    guardArgs.push(arg);
  } else {
    positional.push(arg);
  }
}
const email = positional[0];

if (!email) {
  console.error('Please provide an email address.');
  console.error(
    'Usage: npm run delete-user -- <email> [--confirm-db <db>] [--yes-production]',
  );
  process.exit(1);
}

try {
  assertDestructiveDbAllowed({
    args: guardArgs,
    action: `delete-user ${email}`,
  });
} catch (error) {
  Logger.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

deleteUser(email);

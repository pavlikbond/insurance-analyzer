// Makes an existing account an admin: npm run admin:grant -- <email>
import "dotenv/config";
import { grantAdmin } from "../utils/roles.js";

const email = process.argv[2]?.trim();
if (!email || process.argv.length > 3) {
  console.error("Usage: npm run admin:grant -- <email>");
  process.exit(1);
}

try {
  const previousRole = await grantAdmin(email);
  if (previousRole === null) {
    console.error(`No account uses ${email}. Sign up in the app first, then run this again.`);
    process.exit(1);
  }
  console.log(previousRole === "admin" ? `${email} is already an admin.` : `${email} is now an admin (was ${previousRole}).`);
  process.exit(0);
} catch (error) {
  console.error("Could not grant admin access:", error);
  process.exit(1);
}

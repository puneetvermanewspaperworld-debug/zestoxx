// Loaded into the test server of e2e/account-isolation.spec.ts with `node --import tsx --import <this file>`: the app's database is the
// in-memory stand-in (lib/testing/fake-prisma.ts), so the real routes and the real cookie logic run with no database and nothing outside
// the test server's own memory is read or written. lib/db.ts takes globalThis.prisma when it is there.
import { createFakePrisma } from "../../lib/testing/fake-prisma.ts";

globalThis.prisma = createFakePrisma().db;

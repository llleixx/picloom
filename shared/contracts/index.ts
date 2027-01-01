import { account } from "./account";
import { library } from "./library";
import { administration } from "./administration";
import { processing } from "./processing";
export const contracts = {
  ...account,
  ...library,
  ...administration,
  ...processing,
};
export type Contracts = typeof contracts;
export type OperationId = keyof Contracts;

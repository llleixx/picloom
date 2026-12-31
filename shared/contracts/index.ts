import { account } from "./account";
import { library } from "./library";
import { administration } from "./administration";
export const contracts = { ...account, ...library, ...administration };
export type Contracts = typeof contracts;
export type OperationId = keyof Contracts;

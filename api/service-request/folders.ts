import { createSingleEndpointApp, foldersMiddleware } from "../_shared.js";

export const config = {
  maxDuration: 60,
};

export default createSingleEndpointApp("GET", foldersMiddleware);

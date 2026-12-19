import { createSingleEndpointApp, uploadMiddleware } from "../_shared.js";

export const config = {
  maxDuration: 60,
};

export default createSingleEndpointApp("POST", uploadMiddleware);

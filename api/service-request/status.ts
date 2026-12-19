import { createSingleEndpointApp, statusMiddleware } from "../_shared.js";

export default createSingleEndpointApp("GET", statusMiddleware);

import { createSingleEndpointApp, handleHealth } from "./_shared.js";

export default createSingleEndpointApp("GET", [handleHealth]);

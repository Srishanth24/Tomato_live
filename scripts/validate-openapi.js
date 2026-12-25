import SwaggerParser from '@apidevtools/swagger-parser';
import { openapi } from '../src/config/openapi.js';

await SwaggerParser.validate(structuredClone(openapi));
console.log('OpenAPI 3.0.3 specification validated.');

import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";

async function bootstrap() {
	// NestExpressApplication so the text body parser comes from
	// @nestjs/platform-express — express itself is not a direct dependency
	// and must not be imported here (unresolvable in the pruned prod image)
	const app = await NestFactory.create<NestExpressApplication>(AppModule);
	app.use(cookieParser());
	// GEDCOM import posts the raw file content as text/plain
	app.useBodyParser("text", { type: "text/plain", limit: "25mb" });
	app.useGlobalPipes(
		new ValidationPipe({ whitelist: true, transform: true }),
	);
	await app.listen(process.env.BACKEND_PORT ?? 3000);
	console.log(`Backend started : ${process.env.BACKEND_URL}/api`);
	console.log(`GraphQL started : ${process.env.BACKEND_URL}/graphql`);
	console.log(`Frontend started : ${process.env.FRONTEND_URL}`);
}

void bootstrap();

import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { text } from "express";
import { AppModule } from "./app.module";

async function bootstrap() {
	const app = await NestFactory.create(AppModule);
	app.use(cookieParser());
	// GEDCOM import posts the raw file content as text/plain
	app.use(text({ type: "text/plain", limit: "25mb" }));
	app.useGlobalPipes(
		new ValidationPipe({ whitelist: true, transform: true }),
	);
	await app.listen(process.env.BACKEND_PORT ?? 3000);
	console.log(`Backend started : ${process.env.BACKEND_URL}/api`);
	console.log(`GraphQL started : ${process.env.BACKEND_URL}/graphql`);
	console.log(`Frontend started : ${process.env.FRONTEND_URL}`);
}

void bootstrap();

import {App, TFile, FileSystemAdapter} from "obsidian";
import * as fs from "fs";
import * as path from "path";

type ResolvedImage = { full: string, filename: string, alt: string, file: TFile };
type MigratedImage = ResolvedImage & { exportedName: string };

interface ImageMigratorOptions {
	sourcePath: string;
	projectFolder: string;
	imagesFolder: string;
	webImagesPath: string;
}


export default class ImageMigrator {
	private imageLinks: {full: string, filename: string, alt: string}[]
	private resolvedImages: ResolvedImage[];
	private migratedImages: MigratedImage[];

	constructor(private app: App, private options: ImageMigratorOptions) {}

	migrate(content: string): string {
		this.getImageLinks(content);
		this.resolveImageLinks();
		this.migrateImages();

		return this.rewriteLinks(content);
	}

	private getImageLinks(content: string) {
		const matches = content.matchAll(
			/!\[\[([^\]]+\.(?:png|jpe?g|gif|svg|webp|bmp|avif))(?:\|([^\]])*)?\]\]/gi
		);
		const all = Array.from(matches, m => ({
			full: m[0],
			filename: m[1],
			alt: m[2],
		}));

		const excalidrawMatches = content.matchAll(
			/!\[\[([^\]]+\.excalidraw)(?:\|([^\]])*)?\]\]/gi
		);
		for (const m of excalidrawMatches) {
			const excalidrawName = m[1];
			const sidecarName = excalidrawName.replace(/\.excalidraw$/, ".excalidraw.svg");
			all.push({
				full: m[0],
				filename: sidecarName,
				alt: m[2],
			});
		}

		this.imageLinks = [...new Map(all.map(l => [l.full, l])).entries()].map(([, l]) => l);
	}

	private resolveTargetName(targetDir: string, filename: string): string {
		const ext = path.extname(filename);
		const base = path.basename(filename, ext);
		let candidate = filename;
		let i = 1;
		while (fs.existsSync(path.join(targetDir, candidate))) {
			candidate = `${base}-${i}${ext}`;
			i++;
		}
		return candidate;
	}

	private resolveImageLinks() {
		const seen = new Set<string>();
		this.resolvedImages = [];

		for (const link of this.imageLinks) {
			const file = this.app.metadataCache.getFirstLinkpathDest(link.filename, this.options.sourcePath);

			if (!(file instanceof TFile)) {
				throw new Error(`Image not found in vault: ${link.filename}`);
			}
			if (!seen.has(file.path)) {
				seen.add(file.path);
				this.resolvedImages.push({ ...link, file });
			}
		}
	}

	private migrateImages() {
		const targetDir = path.join(this.options.projectFolder, this.options.imagesFolder);
		if (!fs.existsSync(targetDir)) {
			throw new Error(`Images folder does not exist: ${targetDir}`);
		}

		this.migratedImages = this.resolvedImages.map(image => {
			const sourcePath = path.join(
				(this.app.vault.adapter as FileSystemAdapter).getBasePath(),
				image.file.path
			);
			const exportedName = this.resolveTargetName(targetDir, image.file.name);
			fs.copyFileSync(sourcePath, path.join(targetDir, exportedName));
			return { ...image, exportedName };
		});
	}

	private rewriteLinks(content: string): string {
		return this.migratedImages.reduce((acc, image) => {
			const alt = (image.alt && isNaN(Number(image.alt))) ? image.alt : image.file.name;
			const encodedName = encodeURIComponent(image.exportedName);
			const link = this.options.webImagesPath
				? `${this.options.webImagesPath.replace(/\/$/, "")}/${encodedName}`
				: path.relative(
					this.options.projectFolder,
					path.resolve(this.options.projectFolder, this.options.imagesFolder, image.exportedName)
				);
			const newLink = `![${alt}](${link})`;
			return acc.split(image.full).join(newLink);
		}, content);
	}
}

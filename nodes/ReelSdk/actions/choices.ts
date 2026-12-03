import type { INodePropertyOptions } from 'n8n-workflow';

export const ENGLISH_VOICES = [
	'amalthea',
	'andromeda',
	'apollo',
	'arcas',
	'aries',
	'asteria',
	'athena',
	'atlas',
	'aurora',
	'callista',
	'cora',
	'cordelia',
	'delia',
	'draco',
	'electra',
	'harmonia',
	'helena',
	'hera',
	'hermes',
	'hyperion',
	'iris',
	'janus',
	'juno',
	'jupiter',
	'luna',
	'mars',
	'minerva',
	'neptune',
	'odysseus',
	'ophelia',
	'orion',
	'orpheus',
	'pandora',
	'phoebe',
	'pluto',
	'saturn',
	'thalia',
	'theia',
	'vesta',
	'zeus',
];

export const SPANISH_VOICES = [
	'alvaro',
	'aquila',
	'carina',
	'celeste',
	'diana',
	'estrella',
	'javier',
	'nestor',
	'selena',
	'sirio',
];

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

const voiceOptions = (
	voices: string[],
	language: string,
	defaultVoice: string,
): INodePropertyOptions[] =>
	voices.map((voice) => ({
		name: `${capitalize(voice)} (${language})`,
		value: voice,
		...(voice === defaultVoice ? { description: `The default ${language} voice` } : {}),
	}));

export const ENGLISH_VOICE_OPTIONS = voiceOptions(ENGLISH_VOICES, 'English', 'luna');
export const SHORT_VOICE_OPTIONS = [
	...ENGLISH_VOICE_OPTIONS,
	...voiceOptions(SPANISH_VOICES, 'Spanish', 'aquila'),
];

export const FALLBACK_FORMATS: Array<{ id: string; name: string; description: string }> = [
	{
		id: 'bedtime-story',
		name: 'Bedtime story',
		description: 'A calm, cozy story for kids that ends in a sleepy goodnight.',
	},
	{
		id: 'scary-story',
		name: 'Scary story',
		description: 'A creepy story told as if it really happened, ending on a chill.',
	},
	{
		id: 'trivia-quiz',
		name: 'Trivia quiz',
		description: 'Quiz questions with a countdown to guess, then the answer and a fun fact.',
	},
	{
		id: 'motivation',
		name: 'Motivation',
		description: 'A short, intense pep talk that ends on a line worth saving.',
	},
	{
		id: 'bible-story',
		name: 'Bible story',
		description: 'A Bible story retold simply and faithfully, with what it means today.',
	},
	{
		id: 'did-you-know',
		name: 'Did you know',
		description: 'Surprising facts about your topic, stacked from good to mind-blowing.',
	},
	{
		id: 'history-story',
		name: 'History story',
		description: 'One real moment from history, told as a story with a twist.',
	},
	{
		id: 'myth',
		name: 'Myth',
		description: 'A legend from Greek, Norse or any mythology, retold like a fireside tale.',
	},
	{
		id: 'true-crime',
		name: 'True crime',
		description: 'A real case told like a documentary: the crime, the clues, the twist.',
	},
];

export const ASPECT_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Vertical (9:16)', value: '9:16', description: 'TikTok, Reels and YouTube Shorts' },
	{ name: 'Square (1:1)', value: '1:1' },
	{ name: 'Horizontal (16:9)', value: '16:9', description: 'YouTube and websites' },
];

export const IMAGE_STYLE_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Cinematic', value: 'cinematic' },
	{ name: 'Photoreal', value: 'photoreal' },
	{ name: 'Anime', value: 'anime' },
	{ name: '3D Cartoon', value: '3d-cartoon' },
	{ name: 'Watercolor', value: 'watercolor' },
	{ name: 'Comic', value: 'comic' },
	{ name: 'Dark Documentary', value: 'dark-documentary' },
	{ name: 'Oil Painting', value: 'oil-painting' },
];

export const SHORT_LANGUAGE_OPTIONS: INodePropertyOptions[] = [
	{ name: 'English', value: 'en' },
	{ name: 'Spanish', value: 'es' },
	{ name: 'French', value: 'fr' },
	{ name: 'Japanese', value: 'ja' },
	{ name: 'Chinese', value: 'zh' },
	{ name: 'Korean', value: 'ko' },
];

export const MUSIC_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Auto', value: 'auto', description: 'Music that fits the video' },
	{ name: 'None', value: 'none' },
	{ name: 'Lofi', value: 'lofi' },
	{ name: 'Chill', value: 'chill' },
	{ name: 'Upbeat', value: 'upbeat' },
	{ name: 'Cinematic', value: 'cinematic' },
	{ name: 'Dramatic', value: 'dramatic' },
	{ name: 'Dark', value: 'dark' },
	{ name: 'Energetic', value: 'energetic' },
	{ name: 'Inspiring', value: 'inspiring' },
];

export const CAPTION_PRESET_OPTIONS: INodePropertyOptions[] = [
	{
		name: 'Bold',
		value: 'bold',
		description: 'Three big uppercase words in the middle, yellow highlight',
	},
	{
		name: 'Karaoke',
		value: 'karaoke',
		description: 'Five words at the bottom, the spoken word lights up',
	},
	{ name: 'Minimal', value: 'minimal', description: 'Small, clean subtitles at the bottom' },
];

export const CAPTION_OPTIONS: INodePropertyOptions[] = [
	...CAPTION_PRESET_OPTIONS,
	{ name: 'Off', value: 'off', description: 'No captions' },
];

export const CAPTION_FONT_OPTIONS: INodePropertyOptions[] = [
	'Montserrat',
	'Anton',
	'Bebas Neue',
	'Poppins',
].map((font) => ({ name: font, value: font }));

export const CAPTION_POSITION_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Top', value: 'top' },
	{ name: 'Middle', value: 'middle' },
	{ name: 'Bottom', value: 'bottom' },
];

export const QUALITY_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Draft', value: 'draft', description: 'Fastest, for previews' },
	{ name: 'Standard', value: 'standard' },
	{ name: 'High', value: 'high', description: 'Sharpest, takes longer' },
];

export const SLIDESHOW_SIZE_OPTIONS: INodePropertyOptions[] = [
	{
		name: 'Vertical (9:16)',
		value: '9:16',
		description: '1080 x 1920, for TikTok, Reels and Shorts',
	},
	{ name: 'Horizontal (16:9)', value: '16:9', description: '1920 x 1080' },
	{ name: 'Square (1:1)', value: '1:1' },
	{ name: 'Portrait (4:5)', value: '4:5', description: 'Instagram feed' },
	{ name: 'Portrait (3:4)', value: '3:4' },
	{ name: 'Landscape (4:3)', value: '4:3' },
];

const TRANSITION_NAMES: Array<[string, string]> = [
	['fade', 'Fade'],
	['random', 'Random'],
	['none', 'None (Hard Cut)'],
	['circleclose', 'Circle Close'],
	['circlecrop', 'Circle Crop'],
	['circleopen', 'Circle Open'],
	['coverdown', 'Cover Down'],
	['coverleft', 'Cover Left'],
	['coverright', 'Cover Right'],
	['coverup', 'Cover Up'],
	['diagbl', 'Diagonal Bottom Left'],
	['diagbr', 'Diagonal Bottom Right'],
	['diagtl', 'Diagonal Top Left'],
	['diagtr', 'Diagonal Top Right'],
	['dissolve', 'Dissolve'],
	['distance', 'Distance'],
	['fadeblack', 'Fade Through Black'],
	['fadefast', 'Fade Fast'],
	['fadegrays', 'Fade Through Gray'],
	['fadeslow', 'Fade Slow'],
	['fadewhite', 'Fade Through White'],
	['hblur', 'Horizontal Blur'],
	['horzclose', 'Horizontal Close'],
	['horzopen', 'Horizontal Open'],
	['hlslice', 'Slice Left'],
	['hrslice', 'Slice Right'],
	['vuslice', 'Slice Up'],
	['vdslice', 'Slice Down'],
	['hlwind', 'Wind Left'],
	['hrwind', 'Wind Right'],
	['vuwind', 'Wind Up'],
	['vdwind', 'Wind Down'],
	['pixelize', 'Pixelize'],
	['radial', 'Radial'],
	['rectcrop', 'Rectangle Crop'],
	['revealdown', 'Reveal Down'],
	['revealleft', 'Reveal Left'],
	['revealright', 'Reveal Right'],
	['revealup', 'Reveal Up'],
	['slidedown', 'Slide Down'],
	['slideleft', 'Slide Left'],
	['slideright', 'Slide Right'],
	['slideup', 'Slide Up'],
	['smoothdown', 'Smooth Down'],
	['smoothleft', 'Smooth Left'],
	['smoothright', 'Smooth Right'],
	['smoothup', 'Smooth Up'],
	['squeezeh', 'Squeeze Horizontal'],
	['squeezev', 'Squeeze Vertical'],
	['vertclose', 'Vertical Close'],
	['vertopen', 'Vertical Open'],
	['wipebl', 'Wipe Bottom Left'],
	['wipebr', 'Wipe Bottom Right'],
	['wipedown', 'Wipe Down'],
	['wipeleft', 'Wipe Left'],
	['wiperight', 'Wipe Right'],
	['wipetl', 'Wipe Top Left'],
	['wipetr', 'Wipe Top Right'],
	['wipeup', 'Wipe Up'],
	['zoomin', 'Zoom In'],
];

export const TRANSITION_OPTIONS: INodePropertyOptions[] = TRANSITION_NAMES.map(([value, name]) => ({
	name,
	value,
}));

export const JOB_TYPE_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Short', value: 'shorts' },
	{ name: 'Slideshow', value: 'slideshow' },
	{ name: 'Captions', value: 'captions' },
	{ name: 'FFmpeg', value: 'ffmpeg' },
];

export const JOB_STATUS_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Queued', value: 'queued' },
	{ name: 'Running', value: 'running' },
	{ name: 'Succeeded', value: 'succeeded' },
	{ name: 'Failed', value: 'failed' },
];

export const OUTPUT_FIELD_LABELS: Record<string, string> = {
	status: 'Status',
	stage: 'Stage',
	video_url: 'Video URL',
	poster_url: 'Poster URL',
	srt_url: 'SRT URL',
	vtt_url: 'VTT URL',
	ass_url: 'ASS URL',
	transcript_url: 'Transcript URL',
	output_url: 'Output URL',
	file_urls: 'File URLs',
	title: 'Title',
	post_caption: 'Post Caption',
	scenes: 'Scenes',
	duration_s: 'Duration',
	cost_usd: 'Cost (USD)',
	usage: 'Usage',
	error: 'Error',
	op: 'Job Type',
	created_at: 'Created At',
	finished_at: 'Finished At',
	outputs: 'Outputs',
	result: 'Result',
	poll_url: 'Poll URL',
};

export const DOWNLOAD_CHOICES: Record<string, INodePropertyOptions> = {
	video: { name: 'Video', value: 'video' },
	poster: { name: 'Poster Image', value: 'poster' },
	srt: { name: 'Captions (SRT)', value: 'srt' },
	vtt: { name: 'Captions (VTT)', value: 'vtt' },
	ass: { name: 'Captions (ASS)', value: 'ass' },
	transcript: { name: 'Transcript (JSON)', value: 'transcript' },
};

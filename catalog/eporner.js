const catalog = require('./eporner.json');

// Official Eporner categories from https://www.eporner.com/cats/.
// Keep each display label beside its verified category route.
const categories = [
  { name: "4K Ultra HD", path: '/cat/4k-porn/' },
  { name: "60 FPS", path: '/cat/60fps/' },
  { name: "AI", path: '/cat/ai/' },
  { name: "Amateur", path: '/cat/amateur/' },
  { name: "Anal", path: '/cat/anal/' },
  { name: "Asian", path: '/cat/asian/' },
  { name: "ASMR", path: '/cat/asmr/' },
  { name: "BBW", path: '/cat/bbw/' },
  { name: "Big Ass", path: '/cat/big-ass/' },
  { name: "Big Dick", path: '/cat/big-dick/' },
  { name: "Big Tits", path: '/cat/big-tits/' },
  { name: "Blonde", path: '/cat/blonde/' },
  { name: "Blowjob", path: '/cat/blowjob/' },
  { name: "Brunette", path: '/cat/brunette/' },
  { name: "Bukkake", path: '/cat/bukkake/' },
  { name: "Casting", path: '/cat/casting/' },
  { name: "Compilation", path: '/cat/compilation/' },
  { name: "Cosplay", path: '/cat/cosplay/' },
  { name: "Creampie", path: '/cat/creampie/' },
  { name: "Cuckold", path: '/cat/cuckold/' },
  { name: "Cumshot", path: '/cat/cumshot/' },
  { name: "Double Penetration", path: '/cat/double-penetration/' },
  { name: "Fetish", path: '/cat/fetish/' },
  { name: "Fisting", path: '/cat/fisting/' },
  { name: "Gloryhole", path: '/cat/gloryhole/' },
  { name: "Group Sex", path: '/cat/group-sex/' },
  { name: "Hardcore", path: '/cat/hardcore/' },
  { name: "HD Porn 1080p", path: '/cat/hd-1080p/' },
  { name: "HD Sex", path: '/cat/hd-sex/' },
  { name: "Hentai", path: '/cat/hentai/' },
  { name: "Homemade", path: '/cat/homemade/' },
  { name: "Hotel", path: '/cat/hotel/' },
  { name: "Hotwife", path: '/cat/hotwife/' },
  { name: "Housewives", path: '/cat/housewives/' },
  { name: "HQ Porn", path: '/cat/hq-porn/' },
  { name: "Indonesia", path: '/cat/indonesia/' },
  { name: "Interracial", path: '/cat/interracial/' },
  { name: "Japanese", path: '/cat/japanese/' },
  { name: "Latina", path: '/cat/latina/' },
  { name: "Lesbian", path: '/cat/lesbians/' },
  { name: "Lingerie", path: '/cat/lingerie/' },
  { name: "Massage", path: '/cat/massage/' },
  { name: "Masturbation", path: '/cat/masturbation/' },
  { name: "Mature", path: '/cat/mature/' },
  { name: "MILF", path: '/cat/milf/' },
  { name: "Nurses", path: '/cat/nurse/' },
  { name: "Office", path: '/cat/office/' },
  { name: "Orgy", path: '/cat/orgy/' },
  { name: "Outdoor", path: '/cat/outdoor/' },
  { name: "PAWG", path: '/cat/pawg/' },
  { name: "Petite", path: '/cat/petite/' },
  { name: "Pinay", path: '/cat/pinay/' },
  { name: "Pornstar", path: '/cat/pornstar/' },
  { name: "POV", path: '/cat/pov-porn/' },
  { name: "Pregnant", path: '/cat/pregnant/' },
  { name: "Public", path: '/cat/public/' },
  { name: "Redhead", path: '/cat/redhead/' },
  { name: "Squirt", path: '/cat/squirt/' },
  { name: "Stepmom", path: '/cat/stepmom/' },
  { name: "Stepsister", path: '/cat/stepsister/' },
  { name: "Striptease", path: '/cat/striptease/' },
  { name: "Students", path: '/cat/students/' },
  { name: "Teen", path: '/cat/teens/' },
  { name: "Threesome", path: '/cat/threesome/' },
  { name: "Toys", path: '/cat/toys/' },
  { name: "Trans", path: '/cat/shemale/' },
  { name: "Uniform", path: '/cat/uniform/' },
  { name: "Webcam", path: '/cat/webcam/' },
];

// Curated feeds are independent fixed routes, not category sorting options.
const specialFeeds = [
  { name: "Top Rated", path: '/top-rated/' },
  { name: "Most Viewed", path: '/most-viewed/' },
  { name: "Best Videos", path: '/best-videos/' },
];

const options = [
  ...specialFeeds.map(entry => entry.name),
  ...categories.map(entry => entry.name),
];

catalog.extra.push({
  name: 'genre',
  options,
});

module.exports = {
  categories,
  specialFeeds,
  catalogs: [catalog],
};

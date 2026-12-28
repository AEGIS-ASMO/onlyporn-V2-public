'use strict';

// Fixed XVideos category routes from the site's main navigation.
// Keep display names and destination paths together so routing stays exact.
const categories = [
  { name: 'AI', path: '/c/AI-239' },
  { name: 'Amateur', path: '/c/Amateur-65' },
  { name: 'Anal', path: '/c/Anal-12' },
  { name: 'Arab', path: '/c/Arab-159' },
  { name: 'Asian', path: '/c/Asian_Woman-32' },
  { name: 'ASMR', path: '/c/ASMR-229' },
  { name: 'Ass', path: '/c/Ass-14' },
  { name: 'BBW', path: '/c/bbw-51' },
  { name: 'Big Ass', path: '/c/Big_Ass-24' },
  { name: 'Big Cock', path: '/c/Big_Cock-34' },
  { name: 'Big Tits', path: '/c/Big_Tits-23' },
  { name: 'Blonde', path: '/c/Blonde-20' },
  { name: 'Blowjob', path: '/c/Blowjob-15' },
  { name: 'Brunette', path: '/c/Brunette-25' },
  { name: 'Cam Porn', path: '/c/Cam_Porn-58' },
  { name: 'Creampie', path: '/c/Creampie-40' },
  { name: 'Cuckold/Hotwife', path: '/c/Cuckold-237' },
  { name: 'Cumshot', path: '/c/Cumshot-18' },
  { name: 'Femdom', path: '/c/Femdom-235' },
  { name: 'Fisting', path: '/c/Fisting-165' },
  { name: 'Fucked Up Family', path: '/c/Fucked_Up_Family-81' },
  { name: 'Gangbang', path: '/c/Gangbang-69' },
  { name: 'Gapes', path: '/c/Gapes-167' },
  { name: 'Interracial', path: '/c/Interracial-27' },
  { name: 'Latina', path: '/c/Latina-16' },
  { name: 'Lesbian', path: '/c/Lesbian-26' },
  { name: 'Lingerie', path: '/c/Lingerie-83' },
  { name: 'Mature', path: '/c/Mature-38' },
  { name: 'Milf', path: '/c/Milf-19' },
  { name: 'Oiled', path: '/c/Oiled-22' },
  { name: 'Redhead', path: '/c/Redhead-31' },
  { name: 'Solo', path: '/c/Solo_and_Masturbation-33' },
  { name: 'Squirting', path: '/c/Squirting-56' },
  { name: 'Stockings', path: '/c/Stockings-28' },
];

// These are popular search shortcuts, not /c/ categories.
// Add a display name here and the catalog selector and route handler pick it up.
const topSearchTerms = [
  'Beach',
  'Casting',
  'Cheating',
  'Chubby',
  'Compilation',
  'Cougar',
  'Deepthroat',
  'Dutch',
  'German',
  'Handjob',
  'Hardcore',
  'Pov',
];

const catalog = {
  type: 'movie',
  name: 'OnlyPorn: Xvideos',
  id: 'xvideos',
  posterShape: 'landscape',
  extra: [
    { name: 'search' },
    {
      name: 'genre',
      options: [
        ...categories.map(category => category.name),
        ...topSearchTerms,
      ],
    },
    { name: 'skip' },
  ],
  extraSupported: ['search', 'genre', 'skip'],
};

module.exports = {
  catalog,
  categories,
  topSearchTerms,
};

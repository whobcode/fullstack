/**
 * The chapter pictures of Shadow & Light, from the book itself in the whoBshade
 * library. Keyed by the chapter's slug in its library address, so a chapter
 * keeps its pictures whatever number the game gives it. Each description is the
 * picture's own alt text from the library page.
 *
 * Story Mode only shows what is in the book. A book still to come (Caspian's
 * story among them) gets its pictures when it is published.
 */
export type StoryPicture = { src: string; alt: string };

const BASE = "https://library.hwmnbn.me/whobshade/lib/media/pictures/";

const BOOK_ONE: Record<string, [string, string][]> = {
  "prologue": [
    ["3-mxqqab1vchtw", "The pink sun with ten worlds on tilted orbits."],
    ["3-mxqpei7g9lmk", "The crystallized pink sun streaking through space toward our yellow Sun."],
    ["3-mxqpfqy2tv9k", "Ten colored crystals burst from the Sun and fall toward Earth."],
    ["3-mxqpf1tetgi6", "A cutaway of Earth with roots of light spreading from its glowing core."],
  ],
  "mercy": [
    ["57-my0ekes7742c", "Mercy sits alone at a dark bus window at night, his face reflected in the glass."],
    ["57-mxr1ntt2qnff", "Mercy sits on the carport roof at midnight, watching streaks of light cross the sky over Frayser."],
    ["57-mxr1pywu49wn", "Mercy stands in the kitchen as the first quake shakes the house."],
  ],
  "the-dark-room": [
    ["58-mxr1q7xvw0lc", "Mercy in the kitchen, staring at a shadow that moves a heartbeat late."],
    ["58-mxr1whk0kfk7", "In the dark room, Mercy stands over his own shadow."],
    ["58-my0enewh9mis", "Mercy sits on the floor, watching his mother sleep on the couch at dawn."],
  ],
  "weaver": [
    ["59-mxr1qkdwtn56", "Colored light seeps from cracks in the school field as students look on."],
    ["59-mxr1wn216glc", "Dre, Kendall and Bryce behind the school trailers at sunset."],
    ["59-mxr1wpn7hrqu", "Mercy with threads of violet darkness between his raised hands."],
  ],
  "the-hold": [
    ["60-mxr1r0wprz7u", "Mercy reaches into a pocket of folded darkness."],
    ["60-mxr1ws3bgo3a", "A boy stands alone on an empty street at night in a pool of shadow."],
    ["60-mxr1r5mzcksd", "In the gray of the Hold, light flows out of a sleeping figure's chest."],
    ["60-mxr1wu1lxxeu", "Mercy on the carport roof on the anniversary night, looking out over the dim city."],
  ],
  "shades": [
    ["61-mxr1wwxcrbec", "In the gray of the Hold, the first shade kneels before Mercy."],
    ["61-mxr1wzj1gauu", "A woman walks home safely down a quiet street at night."],
    ["61-mxr1rjykqcwi", "A shade stands in Mercy's room before dawn."],
  ],
  "a-clean-house": [
    ["62-mxr21cr8q37i", "Curtis in the hallway at night with a flashlight, Mercy in bed behind the door."],
    ["62-mxr22ijwcx1v", "Mercy's mother in the kitchen holding her phone as the dark reaches for it."],
    ["62-mxr1rwc8mrtm", "Two little boys chase a red ball across a backyard in Jackson."],
  ],
  "light-makes-shadow": [
    ["63-mxr1s5wbj49q", "A quiet Memphis street at night, kids out on bikes and porch lights on."],
    ["63-mxr1xb42ribf", "People walk away through smoke from the collapsed parking garage downtown."],
    ["63-mxr21gvxamwn", "Federal soldiers crouch outside the house in Frayser during the floodlight raid."],
  ],
  "city-hall": [
    ["64-mxr1simu2gic", "Mercy at a window on the top floor of the empty tower, looking over Memphis."],
    ["64-mxr1skjtc625", "Mercy stands before the city council in City Hall."],
    ["64-mxr1xfrrak19", "The National Guard convoy stopped on the highway at sunset, figures lining the road."],
    ["64-mxr1xhkk9588", "The Pyramid on the river at night, glowing violet, with Mercy at its foot."],
  ],
  "washington": [
    ["65-mxr1xkzh6geo", "Mercy at the end of the table in the Situation Room."],
    ["65-mxr1t29ecfr5", "The President hands Mercy the folded order."],
    ["65-mxr1t4h7t07r", "Mercy kneels before his mother in her chair in the Hold."],
  ],
  "lord-mercy": [
    ["66-mxr22kpjakai", "A hooded figure walks up a snowy mountain path toward a fortress."],
    ["66-mxr1tk4isxwf", "Mercy alone under the point of the Pyramid."],
    ["66-mxr1xw0vypcc", "A south Memphis neighborhood seen from above at night."],
  ],
  "quira": [
    ["67-my0ehmk82se8", "Quira in purple scrubs digs through the rubble, shouting, while a shade stands stuck behind her."],
    ["67-my0ekg4hepta", "Quira and Mercy lift a heavy broken beam together in the rubble."],
    ["67-mxr235nmw9sn", "Mercy on the curb at sunrise with a water bottle, beside the broken building."],
  ],
  "her-shadow": [
    ["68-mxr1y64pmhm6", "Quira's family's small white house under a big pecan tree, family on the porch."],
    ["68-mxr1y80q7ezm", "Mercy walks along the flooded riverfront at sunset."],
    ["68-mxr1zkb0e2is", "Mercy lays Tre down on the porch, a faint green light in his chest."],
    ["68-mxr21po35s7p", "Mercy and Quira hold hands under the broken streetlight."],
  ],
  "the-pocket": [
    ["69-my0eho3x4bp5", "Levi at fifteen, with a loose curly afro, round wire glasses and golden eyes, looks up into the light."],
    ["69-my06y297begt", "Levi stands on the tracks at dusk facing two dark figures on the far side."],
    ["69-my0ehxc2aidx", "Levi runs through a dark underpass pulling Omari along, shades with glowing eyes behind them."],
    ["69-my0ekb1na1ly", "Levi and a terrified Omari at the black pool on the tracks as gold light bursts up between the rails."],
    ["69-my06y4eyo6nt", "Levi sits alone on the porch roof, looking out over patched rooftops at the black Pyramid."],
  ],
  "the-staff": [
    ["72-my0ehmdo1uoq", "Levi, golden-eyed, holds his glowing staff for the first time in a pale gold field."],
    ["72-my0ehq4iyg3u", "Levi swings the golden staff at three hooded shades on a foggy street."],
    ["72-my06nybutxqb", "A lone shade stands under a gas station light, practicing with a staff."],
  ],
  "seven": [
    ["73-my0ekawbko1o", "Darius trains Levi to box in a lantern-lit wooden workshop."],
    ["73-my06qnv4i381", "Levi hangs from the golden staff, which floats in midair in a ruined garage."],
    ["73-my06qsttbqg1", "The tea-eyed shade sits on a broken wall, looking down at Levi and his staff."],
  ],
  "one-shadow": [
    ["74-my06o9dt3zep", "A shadow figure dances alone on a night street while a woman watches from her window."],
    ["74-my06oc0cjdc6", "One tiny figure with a light stands at midfield in an enormous stadium."],
    ["74-my06qvzltt4c", "A burst of gold light spreads over a dark field packed with shadow figures."],
    ["74-my06yhl4rg2n", "Lord Mercy, hooded, with his scythe, looks out over the river lights."],
  ],
  "the-first-one-back": [
    ["75-my0ehvdeglz6", "A shade holds the pole on a city bus while Levi watches and Renee drives."],
    ["75-my06oo560epu", "A city bus hangs off the end of a broken viaduct in the rain, held by a streak of gold."],
    ["75-my06qyvxo52o", "Calvin and Dolores hold each other in the rain while a small crowd looks on."],
  ],
  "bring-them-back": [
    ["76-my06ymjncyzg", "The hardware store turned into a shelter, with blankets, lanterns and coffee."],
    ["76-my06r28xzf6z", "High over the river, Levi hangs from his floating staff with a man in his grip."],
    ["76-my0eo2u5udku", "Levi stands guard on the tracks at dusk while Khalil and Omari hold on to each other."],
  ],
  "the-tainted": [
    ["77-my06ypgo5mme", "Mr. Otis, in his hat, plays the trumpet for a street crowd."],
    ["77-my06rx2g8izi", "Amos Teague in a pale suit as dark red and indigo clouds boil up around him."],
    ["77-my0ehxftf99l", "Levi stands in a wrecked street with his staff blazing, two masked Tainted closing in."],
    ["77-my06s40ucf5k", "A dented trumpet hangs on a church wall above a few wildflowers."],
  ],
  "the-scythe": [
    ["78-my06uau2yto5", "Mercy, hooded, stands on black water holding a dark blue blade full of stars."],
    ["78-my0ehzuq0rnf", "Mercy kneels with his head in his mother's lap."],
    ["78-my06shv587jq", "The scythe stands by itself, dripping red, over the people in the Hold."],
    ["78-my06sko2lta8", "A hooded figure with a scythe watches the city through a high window."],
  ],
  "glimpses": [
    ["79-my0ehzhmtutr", "Quira and Mercy wash and dry a cup at the sink, the scythe behind them."],
    ["79-my0ei3gnn1iz", "Quira sits in the dark with two small lights glowing under her hands."],
    ["79-my0ei7nwtlqd", "Quira, pregnant, walks uphill in the rain past shades that can't see her, the Pyramid behind."],
  ],
  "blood": [
    ["80-my0ekj0khurs", "Quira and Levi kneel in the rain with their hands locked around his staff."],
    ["80-my0ekn22hzx6", "Mr. Ray and Levi sit side by side on the rail at dawn."],
    ["80-my0eibq7yutu", "Quira laughs in bed as Levi sits beside her, amazed."],
  ],
  "two": [
    ["81-my0ei40tvan2", "Quira shells peas outside the white house while Levi sits beside her."],
    ["81-my0ei7lj42vc", "Levi swings his long golden staff and knocks a flying car away from the tracks."],
    ["81-my0ekixp7f6s", "The newborn twins sleep forehead to forehead, Adorè fair and rosy, Malo dark blood-red."],
    ["81-my06tju5c1o4", "A red star hangs over the river as rows of kneeling shades look up at it."],
  ],
  "above-the-pocket": [
    ["82-my06w8gjomit", "Levi holds up his staff against a giant red blade that fills the night sky."],
    ["82-my0ei6astwf0", "Levi runs down the side of a falling skyscraper with his staff alight."],
    ["82-my06z7tcxh4z", "Mercy, hooded, grips a towel in the ruined kitchen as rain falls through the roof."],
    ["82-my06uxblpjgj", "The rose-colored dome breaks into petals over one kneeling figure and a line of gold."],
    ["82-my06v3nq5cxu", "Mercy kneels under the bare pecan tree, holding baby Malo."],
    ["82-my06v6dt1je5", "A crowded Lagos market full of oranges and laughing people."],
  ],
  "two-years-old": [
    ["83-my0ekjftqsb8", "Adorè, fair and rosy with small horns and long curls, laughs beside a brass pump with a wrench in her hand."],
    ["83-my0eku0xr3ht", "Levi at thirty-two, bearded and scarred, braces on the riverbank with his golden staff."],
    ["83-my0enhsta562", "Malo lays his palm on a tall rainy window at night, his face in the glass."],
  ],
  "the-fourth-rib": [
    ["84-my07dxogf614", "A huge iron airship with a bell slung under it hangs over an old city square at sunset."],
    ["84-my0eknsi64gq", "Levi grips his staff inside the mouth of the great iron bell."],
    ["84-my0eielqx1ua", "Malo sits alone at his table, writing out names by hand."],
  ],
  "eight-kinds-of-weather": [
    ["85-my07e6xel8cl", "Wren stands on the pier with her arms flung wide as the harbor freezes around a fishing boat."],
    ["85-my0ekqq8vg9e", "Levi and little Wren stand together on the frozen harbor under a full moon."],
    ["85-my0ekuz9rmaz", "Levi and Isaiah sit on the kitchen floor while a cat peeks out from under the table."],
  ],
  "the-room": [
    ["86-my0eifm04jtp", "The twins hold the door together as red light burns through its cracks."],
    ["86-my0eij7lmwwo", "Malo falls from the breaking Pyramid, holding on to Silas and his iron arm."],
    ["86-my0enfagod4b", "Levi waves across the river at sunrise to a tiny red figure on the far bank."],
  ],
  "almost-done": [
    ["87-my07jyc6snh8", "Isaiah's shadow rabbit, huge and long-toothed, scatters an army in the tunnel."],
    ["87-my0ekrmyqh6u", "Renee drives her bus one more time with Levi sitting behind her."],
    ["87-my0einp8xnz0", "Levi sits in the grass with an arm around Adorè as she cries, under the leaning tree and the stars."],
  ],
  "the-seven-days": [
    ["88-my07ey22fk1b", "Levi walks alone toward an endless army of shades between two walls of ocean."],
    ["88-my07f18xumjh", "A hooded giant made of shades stands up through the clouds with its scythe."],
    ["88-my0eky4w13h0", "Levi and Mercy face each other with gold light bursting between them."],
    ["88-my07f90cy9o6", "Two figures fall burning toward the Earth, trailing gold and red."],
  ],
  "the-seventh-day": [
    ["89-my0ein11br9q", "Levi lies by the old car in the dark, talking to a bruised boy in a black hoodie."],
    ["89-my0el36kqs4d", "Levi and Mercy sit on a wet sandbar at sunrise with a dark sword standing between them."],
    ["89-my07k4a9or66", "Two wisps of light, one gold and one deep blue, rise from a small sandbar toward the sky."],
  ],
  "where-they-go": [
    ["90-my07grdhhrgu", "Renee stands on a crate under the leaning tree before an enormous crowd."],
    ["90-my07guu1hyxz", "A hat lies under the tree while a thread of golden-brown light goes up through the branches."],
    ["90-my07k8prh4go", "Neighbors sit around a lamp at the gas station late at night, talking it out."],
  ],
  "the-fable": [
    ["91-my07h0y8neuv", "A giant marble hero stands on a serpent while a hooded woman looks up at him."],
    ["91-my0eimrcqcw3", "Adorè stands at the wall above an army in red coats."],
    ["91-my0eiqybgfyv", "Malo sits in the snow with a bucket, watching the hospital burn."],
  ],
  "almost-forgotten": [
    ["92-my0eiqzy458h", "Tamsin stands by the canal with a boat held up overhead."],
    ["92-my0eiuh0yovj", "Tamsin stands at the end of the rope bridge, smoke rising from her chest, facing the soldiers."],
    ["92-my0eixzsmdlj", "Adorè, who still looks twenty-five, rocks on her snowy porch with her cats around her."],
  ],
  "the-warring-kind": [
    ["93-my07hhvlvptk", "Fire and storm close in on a grassy bowl with one tree in the middle."],
    ["93-my07khgncrr1", "Ordinary people link arms around the old tree as the armies press in."],
    ["93-my0el33yi64p", "Tamsin hangs the crown on a branch while an army kneels."],
  ],
  "the-door": [
    ["94-my07hr46o5ew", "The great arch stands in its crater at the end of a straight road."],
    ["94-my07kk07ox2t", "A phoenix flies out of the arch from a green sky with floating mountains."],
    ["94-my07hxst82k8", "A huge golden dragon's eye fills the arch above a few small people."],
    ["94-my0eiur1laul", "Adorè walks away from the empty chair at sunset, smiling to herself."],
    ["94-my0el9tl1x33", "Juno kneels in the smoking crater, holding a baby phoenix."],
  ],
};

/** A chapter's pictures, in the book's order, from its library address. None for a chapter the library doesn't have. */
export function chapterPictures(libraryUrl: string | null | undefined): StoryPicture[] {
  const slug = libraryUrl?.match(/\/books\/book-one\/([a-z0-9-]+)\/?$/)?.[1];
  return (slug && BOOK_ONE[slug]?.map(([file, alt]) => ({ src: `${BASE}${file}.jpg`, alt }))) || [];
}

/** The picture for one scene of a chapter: the scenes share the chapter's pictures out in order. */
export function scenePicture(pictures: StoryPicture[], sceneIndex: number, sceneCount: number): StoryPicture | null {
  if (!pictures.length || sceneCount <= 0) return null;
  const i = Math.min(pictures.length - 1, Math.floor((Math.max(0, sceneIndex) * pictures.length) / sceneCount));
  return pictures[i];
}

/** Every chapter slug that has pictures, for tests. */
export const PICTURED_CHAPTERS = Object.keys(BOOK_ONE);
